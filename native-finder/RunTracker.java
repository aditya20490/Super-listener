package com.taskautomator;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.WritableMap;

import java.util.List;

/**
 * Replaces the old full-screen "Getting your song" overlay. It draws nothing.
 *
 * While a Music Finder download runs, the real page keeps working in a see-through, touch-through screen
 * (BrowserRunActivity). This class only watches the run and keeps a small status that the app's own screens
 * can read (TaskAutomator.status), so they can show progress inside the song row / Download card.
 * When the run ends (done, failed or stopped) it closes the hidden screen by itself.
 *
 * The hooks are the same five calls the old overlay received: onStart, onStep, onAllSteps, onStopped, shutdown.
 */
final class RunTracker {

    // ---------------------------------------------------------------- the status the app reads

    private static final Object LOCK = new Object();
    private static long sToken = 0;
    private static String sPhase = "idle"; // idle | starting | steps | downloading | done | failed
    private static int sStep = 0;
    private static int sTotal = 0;
    private static long sDone = 0;
    private static long sSize = 0;
    private static String sName = "";
    private static String sMessage = "";

    private static boolean isEnd(String p) {
        return "done".equals(p) || "failed".equals(p);
    }

    /** Called by TaskAutomator.run() right before the hidden screen is opened. */
    static void begin(long token) {
        synchronized (LOCK) {
            sToken = token;
            sPhase = "starting";
            sStep = 0;
            sTotal = 0;
            sDone = 0;
            sSize = 0;
            sName = "";
            sMessage = "";
        }
    }

    static WritableMap snapshot(long token) {
        WritableMap m = Arguments.createMap();
        synchronized (LOCK) {
            boolean mine = token != 0 && token == sToken;
            m.putString("phase", mine ? sPhase : "idle");
            m.putInt("step", mine ? sStep : 0);
            m.putInt("total", mine ? sTotal : 0);
            m.putDouble("done", mine ? (double) sDone : 0);
            m.putDouble("size", mine ? (double) sSize : 0);
            m.putString("name", mine ? sName : "");
            m.putString("message", mine ? sMessage : "");
        }
        return m;
    }

    private static void setPhase(long token, String phase, String message) {
        synchronized (LOCK) {
            if (token != sToken || isEnd(sPhase)) return;
            sPhase = phase;
            if (message != null) sMessage = message;
        }
    }

    private static void setStep(long token, int step, int total) {
        synchronized (LOCK) {
            if (token != sToken || isEnd(sPhase)) return;
            sStep = step;
            sTotal = total;
        }
    }

    private static void setDownload(long token, String name, long done, long size) {
        synchronized (LOCK) {
            if (token != sToken || isEnd(sPhase)) return;
            sPhase = "downloading";
            sName = name == null ? "" : name;
            sDone = done;
            sSize = size;
        }
    }

    private static boolean ended(long token) {
        synchronized (LOCK) {
            return token != sToken || isEnd(sPhase);
        }
    }

    // ---------------------------------------------------------------- one run

    private static final long NO_DOWNLOAD_MS = 60000; // all steps done, but no file started
    private static final long OVERALL_MS = 180000; // nothing at all started the download
    private static final long STALL_MS = 60000; // a file started, then stopped growing

    private final Activity activity;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final int total;
    private final long token;

    private long startAt = 0;
    private long allStepsAt = 0;
    private long lastProgressAt = 0;
    private long lastDone = -1;
    private boolean closed = false;
    private boolean finished = false;

    private final Runnable poll = new Runnable() {
        public void run() {
            if (closed || finished) return;
            pollDownload();
            if (!closed && !finished) handler.postDelayed(this, 400);
        }
    };

    /** Only the hidden run screen gets a tracker. Task Automator's own screens stay exactly as they were. */
    static RunTracker attach(Activity a, int totalSteps, Runnable onStop) {
        if (!(a instanceof BrowserRunActivity)) return null;
        RunTracker t = new RunTracker(a, totalSteps);
        // Invisible, but a hair above zero so the page keeps drawing and running at full speed.
        View root = a.findViewById(android.R.id.content);
        if (root != null) root.setAlpha(0.01f);
        return t;
    }

    private RunTracker(Activity a, int totalSteps) {
        this.activity = a;
        this.total = Math.max(1, totalSteps);
        long t;
        synchronized (LOCK) {
            t = sToken;
        }
        if (t == 0) {
            t = System.currentTimeMillis();
            begin(t);
        }
        this.token = t;
    }

    // ---------------------------------------------------------------- called by the run screen (same hooks as before)

    void onStart() {
        startAt = SystemClock.uptimeMillis();
        setStep(token, 0, total);
        setPhase(token, "steps", null);
        handler.removeCallbacks(poll);
        handler.postDelayed(poll, 400);
    }

    void onStep(int shown, int totalSteps) {
        setStep(token, Math.min(total, Math.max(0, shown)), total);
    }

    void onAllSteps(int failed) {
        if (ended(token)) return;
        allStepsAt = SystemClock.uptimeMillis();
        setStep(token, total, total);
        setPhase(token, "downloading", null);
    }

    void onStopped(String msg) {
        finishWith("failed", msg == null || msg.isEmpty() ? "Stopped." : msg);
    }

    void shutdown() {
        closed = true;
        handler.removeCallbacksAndMessages(null);
        // the screen went away before the run ended (the system closed it, for example)
        if (!finished) setPhase(token, "failed", "The download was interrupted. Try again.");
    }

    // ---------------------------------------------------------------- watching the download

    private void pollDownload() {
        if (ended(token)) return;
        try {
            long now = SystemClock.uptimeMillis();
            List<DownloadItem> list = DownloadStore.all(activity);
            DownloadItem found = null;
            for (DownloadItem d : list) {
                if (d.time >= token) { // newest first: the file this run started
                    found = d;
                    break;
                }
            }
            if (found != null) {
                if ("done".equals(found.status)) {
                    setDownload(token, found.name, found.size > 0 ? found.size : found.done, found.size > 0 ? found.size : found.done);
                    finishWith("done", "");
                    return;
                }
                if ("failed".equals(found.status)) {
                    finishWith("failed", "The download failed. Try again.");
                    return;
                }
                setDownload(token, found.name, found.done, found.size);
                if (found.done != lastDone) {
                    lastDone = found.done;
                    lastProgressAt = now;
                } else if (lastProgressAt > 0 && now - lastProgressAt > STALL_MS) {
                    finishWith("failed", "The download stalled. Try again.");
                }
            } else if (allStepsAt > 0 && now - allStepsAt > NO_DOWNLOAD_MS) {
                finishWith("failed", "The download did not start. Try again.");
            } else if (startAt > 0 && now - startAt > OVERALL_MS) {
                finishWith("failed", "This is taking too long. Try again.");
            }
        } catch (Exception ignored) {
        }
    }

    /** Ends the run and closes the hidden screen. The file itself keeps saving in the background. */
    private void finishWith(String phase, String message) {
        if (finished) return;
        finished = true;
        setPhase(token, phase, message);
        handler.removeCallbacksAndMessages(null);
        try {
            if (!activity.isFinishing()) activity.finish();
        } catch (Exception ignored) {
        }
    }
}
