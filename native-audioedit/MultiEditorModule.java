package com.musicplus.audioedit;

import android.app.Activity;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.Build;
import android.view.HapticFeedbackConstants;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.ShortBuffer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The engine behind the multi-strip Audio Editor screen ("MultiEditor").
 *
 *  - loadSource(uri): decodes a song once to stereo 44.1 kHz and keeps it in memory (strips only point into it).
 *  - setProject(json): the screen sends the whole list of strips + layers. Heavy per-strip work (reverse, speed, pitch,
 *    bass, treble) is done here and remembered, so moving a strip or changing volume / pan / fades costs nothing.
 *  - play / stop / getPosition: plays the mix of all strips; a new project can be sent while it plays.
 *  - exportWav / exportM4a: writes the mix to a file a piece at a time.
 * The song files on the phone are never changed. The old single-song "AudioEditor" module is left as it was.
 */
public class MultiEditorModule extends ReactContextBaseJavaModule {

    private static final int SR = MultiMix.SR;
    private static final int PEAKS_PER_SEC = 25;
    private static final long CACHE_LIMIT_BYTES = 150L * 1024 * 1024;

    private final ExecutorService pool = Executors.newSingleThreadExecutor();
    private final Object lock = new Object();

    private static final class Source {
        short[] pcm; // stereo, SR
        int frames;
    }

    private final Map<Integer, Source> sources = new HashMap<Integer, Source>();
    private final Map<String, Integer> sourceByUri = new HashMap<String, Integer>();
    private int nextSid = 1;
    private long sourceBytes = 0;

    // processed copies of strips (reverse / speed / pitch / EQ), remembered by their settings
    private final LinkedHashMap<String, short[]> cache = new LinkedHashMap<String, short[]>(16, 0.75f, true);

    private volatile MultiMix.Clip[] mix = new MultiMix.Clip[0];

    // playback
    private volatile AudioTrack track;
    private Thread writer;
    private volatile boolean playing = false;
    private volatile boolean ended = false;
    private volatile long pbStart = 0;

    public MultiEditorModule(ReactApplicationContext context) {
        super(context);
    }

    @Override
    public String getName() {
        return "MultiEditor";
    }

    private void emit(String name, WritableMap m) {
        try {
            getReactApplicationContext().getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class).emit(name, m);
        } catch (Exception ignored) {
        }
    }

    private void progress(double fraction, String stage) {
        WritableMap m = Arguments.createMap();
        m.putDouble("fraction", fraction);
        m.putString("stage", stage);
        emit("AudioEditorProgress", m);
    }

    // ---------------------------------------------------------------- decoding

    private static final class Shorts {
        short[] a = new short[1 << 20];
        int n = 0;

        void ensure(int more) {
            if (n + more > a.length) {
                long want = Math.max((long) a.length * 2, (long) n + more);
                if (want > Integer.MAX_VALUE - 8) throw new OutOfMemoryError("too long");
                a = java.util.Arrays.copyOf(a, (int) want);
            }
        }
    }

    /** Decodes a file to stereo audio at SR. */
    private short[] decode(String uriText) throws Exception {
        Context ctx = getReactApplicationContext();
        Uri uri = uriText.indexOf("://") > 0 ? Uri.parse(uriText) : Uri.fromFile(new File(uriText));
        MediaExtractor ex = new MediaExtractor();
        MediaCodec codec = null;
        try {
            ex.setDataSource(ctx, uri, null);
            int ti = -1;
            MediaFormat fmt = null;
            for (int i = 0; i < ex.getTrackCount(); i++) {
                MediaFormat f = ex.getTrackFormat(i);
                String mime = f.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) {
                    ti = i;
                    fmt = f;
                    break;
                }
            }
            if (ti < 0) throw new Exception("This file has no audio.");
            ex.selectTrack(ti);
            int rate = fmt.containsKey(MediaFormat.KEY_SAMPLE_RATE) ? fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE) : 44100;
            int chans = fmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT) ? fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT) : 2;
            long durUs = fmt.containsKey(MediaFormat.KEY_DURATION) ? fmt.getLong(MediaFormat.KEY_DURATION) : 0;
            if (durUs > 20L * 60 * 1000000L) throw new Exception("This song is longer than 20 minutes. The editor handles up to 20 minutes.");
            if (durUs > 0) {
                long estBytes = durUs * SR / 1000000L * 4L;
                long budget = (long) (Runtime.getRuntime().maxMemory() * 0.55);
                if (sourceBytes + estBytes * 2 > budget) {
                    throw new Exception("There is too much audio open already. Delete a strip or use a shorter song.");
                }
            }
            codec = MediaCodec.createDecoderByType(fmt.getString(MediaFormat.KEY_MIME));
            codec.configure(fmt, null, null, 0);
            codec.start();

            Shorts out = new Shorts();
            if (durUs > 0) {
                long est = durUs * rate / 1000000L * Math.min(2, chans) + 4096;
                if (est < Integer.MAX_VALUE / 2) out.a = new short[(int) est];
            }
            int outCh = Math.min(2, chans);
            int srcCh = chans;
            int encoding = AudioFormat.ENCODING_PCM_16BIT;
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            boolean inDone = false, outDone = false;
            while (!outDone) {
                if (!inDone) {
                    int ii = codec.dequeueInputBuffer(10000);
                    if (ii >= 0) {
                        ByteBuffer ib = codec.getInputBuffer(ii);
                        int sz = ex.readSampleData(ib, 0);
                        if (sz < 0) {
                            codec.queueInputBuffer(ii, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inDone = true;
                        } else {
                            codec.queueInputBuffer(ii, 0, sz, ex.getSampleTime(), 0);
                            ex.advance();
                        }
                    }
                }
                int oi = codec.dequeueOutputBuffer(info, 10000);
                if (oi >= 0) {
                    if (info.size > 0) {
                        ByteBuffer ob = codec.getOutputBuffer(oi);
                        ob.order(ByteOrder.nativeOrder());
                        ob.position(info.offset);
                        ob.limit(info.offset + info.size);
                        if (encoding == AudioFormat.ENCODING_PCM_FLOAT) {
                            FloatBuffer fb = ob.asFloatBuffer();
                            int frames = fb.remaining() / srcCh;
                            out.ensure(frames * outCh);
                            for (int i = 0; i < frames; i++) {
                                for (int c = 0; c < srcCh; c++) {
                                    float v = fb.get();
                                    if (c < outCh) {
                                        int s = Math.round(v * 32767f);
                                        out.a[out.n++] = (short) Math.max(-32768, Math.min(32767, s));
                                    }
                                }
                            }
                        } else {
                            ShortBuffer sb = ob.asShortBuffer();
                            int frames = sb.remaining() / srcCh;
                            out.ensure(frames * outCh);
                            if (srcCh == outCh) {
                                sb.get(out.a, out.n, frames * outCh);
                                out.n += frames * outCh;
                            } else {
                                for (int i = 0; i < frames; i++) {
                                    for (int c = 0; c < srcCh; c++) {
                                        short v = sb.get();
                                        if (c < outCh) out.a[out.n++] = v;
                                    }
                                }
                            }
                        }
                    }
                    codec.releaseOutputBuffer(oi, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) outDone = true;
                } else if (oi == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat nf = codec.getOutputFormat();
                    if (nf.containsKey(MediaFormat.KEY_SAMPLE_RATE)) rate = nf.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                    if (nf.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                        srcCh = nf.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                        outCh = Math.min(2, srcCh);
                    }
                    encoding = nf.containsKey(MediaFormat.KEY_PCM_ENCODING) ? nf.getInteger(MediaFormat.KEY_PCM_ENCODING) : AudioFormat.ENCODING_PCM_16BIT;
                }
            }
            int frames = out.n / outCh;
            short[] pcm = java.util.Arrays.copyOf(out.a, frames * outCh);
            out = null;
            if (frames < 1) throw new Exception("This file has no audio.");
            return MultiMix.toStereoSr(pcm, outCh, rate);
        } finally {
            try {
                if (codec != null) {
                    codec.stop();
                    codec.release();
                }
            } catch (Exception ignored) {
            }
            ex.release();
        }
    }

    /** Opens a song (once; asking again for the same file reuses it). Resolves { sid, duration, peaks }. */
    @ReactMethod
    public void loadSource(final String uri, final Promise promise) {
        pool.execute(new Runnable() {
            public void run() {
                try {
                    Source s = null;
                    int sid = -1;
                    synchronized (lock) {
                        Integer known = sourceByUri.get(uri);
                        if (known != null && sources.get(known) != null) {
                            sid = known;
                            s = sources.get(known);
                        }
                    }
                    if (s == null) {
                        short[] pcm = decode(uri);
                        s = new Source();
                        s.pcm = pcm;
                        s.frames = pcm.length / 2;
                        synchronized (lock) {
                            sid = nextSid++;
                            sources.put(sid, s);
                            sourceByUri.put(uri, sid);
                            sourceBytes += (long) pcm.length * 2L;
                        }
                    }
                    int[] pk = MultiMix.peaks(s.pcm, s.frames, PEAKS_PER_SEC);
                    WritableArray arr = Arguments.createArray();
                    for (int v : pk) arr.pushInt(v);
                    WritableMap m = Arguments.createMap();
                    m.putInt("sid", sid);
                    m.putDouble("duration", s.frames / (double) SR);
                    m.putInt("peaksPerSec", PEAKS_PER_SEC);
                    m.putArray("peaks", arr);
                    promise.resolve(m);
                } catch (OutOfMemoryError e) {
                    promise.reject("E_MEMORY", "This song is too big for the editor on this phone.");
                } catch (Exception e) {
                    promise.reject("E_DECODE", e.getMessage() == null ? "Could not read this song." : e.getMessage());
                } catch (Throwable e) {
                    promise.reject("E_DECODE", "Could not read this song.");
                }
            }
        });
    }

    // ---------------------------------------------------------------- the project

    private static String keyOf(JSONObject o, int sid) {
        return sid + "|" + o.optDouble("in", 0) + "|" + o.optDouble("out", 0) + "|" + o.optBoolean("rev", false) + "|"
                + o.optDouble("speed", 1) + "|" + o.optBoolean("keep", true) + "|" + o.optDouble("pitch", 0) + "|"
                + o.optDouble("bass", 0) + "|" + o.optDouble("treble", 0) + "|" + o.optBoolean("eight", false) + "|"
                + o.optDouble("e8speed", 0.5) + "|" + o.optDouble("e8int", 0.85) + "|" + o.optDouble("e8room", 0.65) + "|" + o.optDouble("e8rev", 0.6);
    }

    /**
     * Applies the whole project: { clips: [{ id, sid, layer, start, in, out, vol, speed, keep, pitch, bass, treble, pan,
     * fadeIn, fadeOut, rev, eight, e8speed, e8int, e8room, e8rev }], layers: [{ mute, solo, vol }] }. Times are seconds. Resolves { duration }.
     */
    @ReactMethod
    public void setProject(final String json, final Promise promise) {
        pool.execute(new Runnable() {
            public void run() {
                try {
                    JSONObject root = new JSONObject(json);
                    JSONArray cl = root.optJSONArray("clips");
                    JSONArray ly = root.optJSONArray("layers");
                    if (cl == null) cl = new JSONArray();
                    if (ly == null) ly = new JSONArray();

                    boolean anySolo = false;
                    for (int i = 0; i < ly.length(); i++) {
                        if (ly.getJSONObject(i).optBoolean("solo", false)) anySolo = true;
                    }

                    ArrayList<MultiMix.Clip> list = new ArrayList<MultiMix.Clip>();
                    HashSet<String> used = new HashSet<String>();
                    for (int i = 0; i < cl.length(); i++) {
                        JSONObject o = cl.getJSONObject(i);
                        int sid = o.optInt("sid", -1);
                        Source s;
                        synchronized (lock) {
                            s = sources.get(sid);
                        }
                        if (s == null) continue;

                        int inF = (int) Math.max(0, Math.min(s.frames - 1, Math.round(o.optDouble("in", 0) * SR)));
                        int outF = (int) Math.max(inF + 1, Math.min(s.frames, Math.round(o.optDouble("out", s.frames / (double) SR) * SR)));
                        double speed = Math.max(0.25, Math.min(4.0, o.optDouble("speed", 1)));
                        boolean keep = o.optBoolean("keep", true);
                        double pitch = o.optDouble("pitch", 0);
                        double bass = o.optDouble("bass", 0);
                        double treble = o.optDouble("treble", 0);
                        boolean rev = o.optBoolean("rev", false);
                        boolean eight = o.optBoolean("eight", false);

                        MultiMix.Clip c = new MultiMix.Clip();
                        if (MultiMix.needsProcessing(rev, speed, keep, pitch, bass, treble, eight)) {
                            String key = keyOf(o, sid);
                            used.add(key);
                            short[] d;
                            synchronized (lock) {
                                d = cache.get(key);
                            }
                            if (d == null) {
                                d = MultiMix.process(s.pcm, s.frames, inF, outF, rev, speed, keep, pitch, bass, treble,
                                        eight, o.optDouble("e8speed", 0.5), o.optDouble("e8int", 0.85), o.optDouble("e8room", 0.65), o.optDouble("e8rev", 0.6));
                                synchronized (lock) {
                                    cache.put(key, d);
                                }
                            }
                            c.data = d;
                            c.off = 0;
                            c.len = d.length / 2;
                        } else {
                            c.data = s.pcm;
                            c.off = inF;
                            c.len = outF - inF;
                        }
                        c.start = Math.max(0L, Math.round(o.optDouble("start", 0) * SR));

                        int li = o.optInt("layer", 0);
                        JSONObject lj = li >= 0 && li < ly.length() ? ly.getJSONObject(li) : null;
                        boolean mute = lj != null && lj.optBoolean("mute", false);
                        boolean solo = lj != null && lj.optBoolean("solo", false);
                        double lvol = lj != null ? lj.optDouble("vol", 1.0) : 1.0;
                        c.audible = anySolo ? solo : !mute;

                        double vol = Math.max(0, Math.min(3.0, o.optDouble("vol", 100) / 100.0)) * lvol;
                        double pan = Math.max(-1.0, Math.min(1.0, o.optDouble("pan", 0)));
                        c.gL = (float) (vol * Math.min(1.0, 1.0 - pan));
                        c.gR = (float) (vol * Math.min(1.0, 1.0 + pan));
                        int half = c.len / 2;
                        c.fadeIn = (int) Math.max(0, Math.min(half, Math.round(o.optDouble("fadeIn", 0) * SR)));
                        c.fadeOut = (int) Math.max(0, Math.min(half, Math.round(o.optDouble("fadeOut", 0) * SR)));
                        list.add(c);
                    }

                    MultiMix.Clip[] arr = list.toArray(new MultiMix.Clip[0]);
                    mix = arr; // the player picks this up on its next piece

                    // keep the remembered copies small: drop the ones this project does not use
                    synchronized (lock) {
                        long total = 0;
                        for (short[] v : cache.values()) total += (long) v.length * 2L;
                        if (total > CACHE_LIMIT_BYTES) {
                            Iterator<Map.Entry<String, short[]>> it = cache.entrySet().iterator();
                            while (it.hasNext() && total > CACHE_LIMIT_BYTES) {
                                Map.Entry<String, short[]> e = it.next();
                                if (used.contains(e.getKey())) continue;
                                total -= (long) e.getValue().length * 2L;
                                it.remove();
                            }
                        }
                    }

                    WritableMap m = Arguments.createMap();
                    m.putDouble("duration", MultiMix.totalFrames(arr) / (double) SR);
                    promise.resolve(m);
                } catch (OutOfMemoryError e) {
                    promise.reject("E_MEMORY", "Not enough memory for that change. Try a shorter strip.");
                } catch (Exception e) {
                    promise.reject("E_PROJECT", e.getMessage() == null ? "Could not apply that." : e.getMessage());
                } catch (Throwable e) {
                    promise.reject("E_PROJECT", "Could not apply that.");
                }
            }
        });
    }

    // ---------------------------------------------------------------- playback

    private void stopPlayback() {
        Thread w;
        AudioTrack t;
        synchronized (lock) {
            playing = false;
            w = writer;
            t = track;
            track = null;
            writer = null;
        }
        if (t != null) {
            try {
                t.pause();
                t.flush();
            } catch (Exception ignored) {
            }
            try {
                t.stop();
            } catch (Exception ignored) {
            }
            try {
                t.release();
            } catch (Exception ignored) {
            }
        }
        if (w != null && w != Thread.currentThread()) {
            try {
                w.join(400);
            } catch (Exception ignored) {
            }
        }
    }

    /** Plays the mix from startSec. */
    @ReactMethod
    public void play(double startSec, Promise promise) {
        try {
            stopPlayback();
            long total = MultiMix.totalFrames(mix);
            if (total <= 0) {
                promise.resolve(false);
                return;
            }
            final long s0 = Math.max(0, Math.min(total - 1, Math.round(startSec * SR)));
            int minBuf = AudioTrack.getMinBufferSize(SR, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_16BIT);
            int bufSize = Math.max(minBuf, SR * 4 / 4);
            final AudioTrack t = new AudioTrack.Builder()
                    .setAudioAttributes(new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                            .build())
                    .setAudioFormat(new AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(SR)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
                            .build())
                    .setBufferSizeInBytes(bufSize)
                    .setTransferMode(AudioTrack.MODE_STREAM)
                    .build();
            synchronized (lock) {
                pbStart = s0;
                ended = false;
                playing = true;
                track = t;
            }
            t.play();
            Thread w = new Thread(new Runnable() {
                public void run() {
                    final int piece = 2048;
                    short[] buf = new short[piece * 2];
                    float[] acc = new float[piece * 2];
                    long pos = s0;
                    long written = 0;
                    try {
                        while (playing && track == t) {
                            MultiMix.Clip[] now = mix;
                            long tot = MultiMix.totalFrames(now);
                            if (pos >= tot) break;
                            int n = (int) Math.min((long) piece, tot - pos);
                            MultiMix.mix(now, pos, n, buf, acc);
                            int wr = t.write(buf, 0, n * 2);
                            if (wr < 0) break;
                            pos += wr / 2;
                            written += wr / 2;
                        }
                        if (playing && track == t) {
                            long until = System.currentTimeMillis() + 3000;
                            while (playing && track == t && System.currentTimeMillis() < until) {
                                long head = t.getPlaybackHeadPosition() & 0xFFFFFFFFL;
                                if (head >= written) break;
                                Thread.sleep(20);
                            }
                            if (playing && track == t) ended = true;
                        }
                    } catch (Exception ignored) {
                    }
                }
            }, "MultiEditorPlay");
            synchronized (lock) {
                writer = w;
            }
            w.start();
            promise.resolve(true);
        } catch (Exception e) {
            promise.reject("E_PLAY", e.getMessage() == null ? "Could not play." : e.getMessage());
        }
    }

    private double positionSeconds() {
        AudioTrack t = track;
        if (t == null) return -1;
        try {
            long head = t.getPlaybackHeadPosition() & 0xFFFFFFFFL;
            long p = pbStart + head;
            long total = MultiMix.totalFrames(mix);
            if (p > total) p = total;
            return p / (double) SR;
        } catch (Exception e) {
            return -1;
        }
    }

    @ReactMethod
    public void getPosition(Promise promise) {
        WritableMap m = Arguments.createMap();
        m.putDouble("position", positionSeconds());
        m.putBoolean("playing", track != null && playing && !ended);
        m.putBoolean("ended", ended);
        promise.resolve(m);
    }

    @ReactMethod
    public void stop(Promise promise) {
        double p = positionSeconds();
        stopPlayback();
        WritableMap m = Arguments.createMap();
        m.putDouble("position", p);
        promise.resolve(m);
    }

    // ---------------------------------------------------------------- saving

    private File exportDir() {
        File dir = new File(getReactApplicationContext().getCacheDir(), "multiedit");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private static String safeName(String name) {
        String safe = name == null ? "" : name.replaceAll("[^A-Za-z0-9._ -]", "_");
        if (safe.trim().length() == 0) safe = "mix";
        return safe;
    }

    @ReactMethod
    public void exportWav(final String name, final String metaJson, final String coverPath, final Promise promise) {
        pool.execute(new Runnable() {
            public void run() {
                try {
                    MultiMix.Clip[] snap = mix;
                    long total = MultiMix.totalFrames(snap);
                    if (total <= 0) {
                        promise.reject("E_NONE", "Add some audio first.");
                        return;
                    }
                    long dataBytes = total * 4L;
                    if (dataBytes > 4000000000L) {
                        promise.reject("E_EXPORT", "This is too long for a WAV file. Choose M4A instead.");
                        return;
                    }
                    File f = new File(exportDir(), safeName(name) + ".wav");
                    BufferedOutputStream out = new BufferedOutputStream(new FileOutputStream(f), 1 << 16);
                    try {
                        ByteBuffer h = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
                        h.put(new byte[]{'R', 'I', 'F', 'F'});
                        h.putInt((int) (36 + dataBytes));
                        h.put(new byte[]{'W', 'A', 'V', 'E', 'f', 'm', 't', ' '});
                        h.putInt(16);
                        h.putShort((short) 1);
                        h.putShort((short) 2);
                        h.putInt(SR);
                        h.putInt(SR * 4);
                        h.putShort((short) 4);
                        h.putShort((short) 16);
                        h.put(new byte[]{'d', 'a', 't', 'a'});
                        h.putInt((int) dataBytes);
                        out.write(h.array());
                        final int piece = 16384;
                        short[] buf = new short[piece * 2];
                        float[] acc = new float[piece * 2];
                        ByteBuffer chunk = ByteBuffer.allocate(piece * 4).order(ByteOrder.LITTLE_ENDIAN);
                        long pos = 0;
                        int lastPct = -1;
                        while (pos < total) {
                            int n = (int) Math.min((long) piece, total - pos);
                            MultiMix.mix(snap, pos, n, buf, acc);
                            chunk.clear();
                            chunk.asShortBuffer().put(buf, 0, n * 2);
                            out.write(chunk.array(), 0, n * 4);
                            pos += n;
                            int pct = (int) (pos * 100 / total);
                            if (pct != lastPct) {
                                lastPct = pct;
                                progress(pos / (double) total, "Writing the WAV file");
                            }
                        }
                        out.flush();
                    } finally {
                        out.close();
                    }
                    promise.resolve(finish(f, false, metaJson, coverPath));
                } catch (OutOfMemoryError e) {
                    promise.reject("E_MEMORY", "Not enough memory to save this.");
                } catch (Exception e) {
                    promise.reject("E_EXPORT", e.getMessage() == null ? "Could not save the file." : e.getMessage());
                } catch (Throwable e) {
                    promise.reject("E_EXPORT", "Could not save the file.");
                }
            }
        });
    }

    @ReactMethod
    public void exportM4a(final String name, final String metaJson, final String coverPath, final Promise promise) {
        pool.execute(new Runnable() {
            public void run() {
                MediaCodec enc = null;
                MediaMuxer mux = null;
                boolean muxStarted = false;
                File f = null;
                boolean ok = false;
                try {
                    MultiMix.Clip[] snap = mix;
                    long total = MultiMix.totalFrames(snap);
                    if (total <= 0) {
                        promise.reject("E_NONE", "Add some audio first.");
                        return;
                    }
                    f = new File(exportDir(), safeName(name) + ".m4a");
                    if (f.exists()) f.delete();

                    MediaFormat fmt = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, SR, 2);
                    fmt.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
                    fmt.setInteger(MediaFormat.KEY_BIT_RATE, 192000);
                    fmt.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 65536);
                    enc = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC);
                    enc.configure(fmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
                    enc.start();
                    mux = new MediaMuxer(f.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);

                    MediaCodec.BufferInfo bi = new MediaCodec.BufferInfo();
                    short[] buf = new short[4096 * 2];
                    float[] acc = new float[4096 * 2];
                    long pos = 0;
                    int trackIndex = -1;
                    int lastPct = -1;
                    boolean inDone = false, outDone = false;
                    while (!outDone) {
                        if (!inDone) {
                            int ii = enc.dequeueInputBuffer(10000);
                            if (ii >= 0) {
                                ByteBuffer ib = enc.getInputBuffer(ii);
                                ib.clear();
                                long pts = pos * 1000000L / SR;
                                if (pos >= total) {
                                    enc.queueInputBuffer(ii, 0, 0, pts, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                                    inDone = true;
                                } else {
                                    int n = (int) Math.min(4096L, Math.min(total - pos, (long) (ib.capacity() / 4)));
                                    MultiMix.mix(snap, pos, n, buf, acc);
                                    ib.order(ByteOrder.nativeOrder());
                                    ib.asShortBuffer().put(buf, 0, n * 2);
                                    enc.queueInputBuffer(ii, 0, n * 4, pts, 0);
                                    pos += n;
                                    int pct = (int) (pos * 100 / total);
                                    if (pct != lastPct) {
                                        lastPct = pct;
                                        progress(pos / (double) total, "Making the M4A file");
                                    }
                                }
                            }
                        }
                        int oi = enc.dequeueOutputBuffer(bi, 10000);
                        if (oi == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                            trackIndex = mux.addTrack(enc.getOutputFormat());
                            mux.start();
                            muxStarted = true;
                        } else if (oi >= 0) {
                            ByteBuffer ob = enc.getOutputBuffer(oi);
                            if ((bi.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) bi.size = 0;
                            if (bi.size > 0 && muxStarted && ob != null) {
                                ob.position(bi.offset);
                                ob.limit(bi.offset + bi.size);
                                mux.writeSampleData(trackIndex, ob, bi);
                            }
                            enc.releaseOutputBuffer(oi, false);
                            if ((bi.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) outDone = true;
                        }
                    }
                    if (muxStarted) {
                        mux.stop();
                        muxStarted = false;
                    }
                    ok = true;
                } catch (OutOfMemoryError e) {
                    promise.reject("E_MEMORY", "Not enough memory to save this.");
                } catch (Exception e) {
                    promise.reject("E_EXPORT", "Could not make the M4A file (" + (e.getMessage() == null ? "unknown problem" : e.getMessage()) + "). Try WAV instead.");
                } catch (Throwable e) {
                    promise.reject("E_EXPORT", "Could not make the M4A file. Try WAV instead.");
                } finally {
                    try {
                        if (enc != null) {
                            enc.stop();
                            enc.release();
                        }
                    } catch (Exception ignored) {
                    }
                    try {
                        if (mux != null) {
                            if (muxStarted) mux.stop();
                            mux.release();
                        }
                    } catch (Exception ignored) {
                    }
                    if (!ok && f != null) f.delete();
                }
                // the encoder and muxer are closed now: write the song details and the cover into the finished file
                if (ok) promise.resolve(finish(f, true, metaJson, coverPath));
            }
        });
    }


    // ---------------------------------------------------------------- song details and cover art

    private static String optStr(JSONObject o, String k) {
        String v = o.optString(k, "");
        return v == null ? "" : v;
    }

    private Tagger.Meta readMeta(String metaJson, String coverPath) throws Exception {
        Tagger.Meta m = new Tagger.Meta();
        if (metaJson != null && metaJson.length() > 1) {
            JSONObject o = new JSONObject(metaJson);
            m.title = optStr(o, "title");
            m.artist = optStr(o, "artist");
            m.album = optStr(o, "album");
            m.albumArtist = optStr(o, "albumArtist");
            m.genre = optStr(o, "genre");
            m.year = optStr(o, "year");
            m.track = optStr(o, "track");
            m.composer = optStr(o, "composer");
            m.comment = optStr(o, "comment");
        }
        if (coverPath != null && coverPath.length() > 0) {
            File cf = new File(coverPath);
            if (cf.exists() && cf.length() > 0 && cf.length() < 40L * 1024 * 1024) {
                byte[] b = new byte[(int) cf.length()];
                java.io.FileInputStream in = new java.io.FileInputStream(cf);
                try {
                    int off = 0;
                    while (off < b.length) {
                        int n = in.read(b, off, b.length - off);
                        if (n < 0) break;
                        off += n;
                    }
                } finally {
                    in.close();
                }
                m.cover = b;
            }
        }
        return m;
    }

    // Tags the finished file. A tagging problem never loses the song: it is still saved, just without the details.
    private WritableMap finish(File f, boolean m4a, String metaJson, String coverPath) {
        boolean tagged = false;
        String err = null;
        try {
            Tagger.Meta meta = readMeta(metaJson, coverPath);
            if (!meta.isEmpty()) {
                if (m4a) Tagger.tagM4a(f, meta);
                else Tagger.tagWav(f, meta);
                tagged = true;
            }
        } catch (Throwable e) {
            err = e.getMessage() == null ? "unknown problem" : e.getMessage();
        }
        WritableMap m = Arguments.createMap();
        m.putString("path", f.getAbsolutePath());
        m.putDouble("bytes", (double) f.length());
        m.putBoolean("tagged", tagged);
        if (err != null) m.putString("tagError", err);
        return m;
    }

    private byte[] readAll(String uriText, long limit) throws Exception {
        Uri u = uriText.indexOf("://") > 0 ? Uri.parse(uriText) : Uri.fromFile(new File(uriText));
        InputStream in = getReactApplicationContext().getContentResolver().openInputStream(u);
        if (in == null) throw new Exception("Could not open that picture.");
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream(1 << 16);
            byte[] buf = new byte[1 << 16];
            long total = 0;
            int n;
            while ((n = in.read(buf)) >= 0) {
                total += n;
                if (total > limit) throw new Exception("That picture is too big (over " + (limit / 1048576) + " MB).");
                out.write(buf, 0, n);
            }
            return out.toByteArray();
        } finally {
            in.close();
        }
    }

    private static void writeFile(File f, byte[] data) throws Exception {
        java.io.FileOutputStream o = new java.io.FileOutputStream(f);
        try {
            o.write(data);
        } finally {
            o.close();
        }
    }

    /**
     * Gets a picture ready to go inside the song. Makes two versions and resolves
     * { fullPath, fullBytes, smallPath, smallBytes, width, height }:
     *  - full: the picture exactly as it is (a JPEG or PNG is used untouched; any other kind becomes a lossless PNG)
     *  - small: a JPEG, longest side at most 1000 px, quality 85 (about what music stores use; far smaller)
     */
    @ReactMethod
    public void prepareCover(final String uri, final Promise promise) {
        pool.execute(new Runnable() {
            public void run() {
                try {
                    byte[] orig = readAll(uri, 30L * 1024 * 1024);
                    BitmapFactory.Options bo = new BitmapFactory.Options();
                    bo.inJustDecodeBounds = true;
                    BitmapFactory.decodeByteArray(orig, 0, orig.length, bo);
                    int w = bo.outWidth, h = bo.outHeight;
                    if (w <= 0 || h <= 0) {
                        promise.reject("E_COVER", "That does not look like a picture.");
                        return;
                    }

                    // the picture, rotated the way the phone says it should be shown
                    int sample = 1;
                    while (Math.max(w, h) / (sample * 2) >= 1000) sample *= 2;
                    BitmapFactory.Options so = new BitmapFactory.Options();
                    so.inSampleSize = sample;
                    Bitmap bm = BitmapFactory.decodeByteArray(orig, 0, orig.length, so);
                    if (bm == null) {
                        promise.reject("E_COVER", "That does not look like a picture.");
                        return;
                    }
                    if (Tagger.isJpeg(orig) && Build.VERSION.SDK_INT >= 24) {
                        try {
                            ExifInterface ex = new ExifInterface(new java.io.ByteArrayInputStream(orig));
                            int o = ex.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
                            int deg = o == ExifInterface.ORIENTATION_ROTATE_90 ? 90 : o == ExifInterface.ORIENTATION_ROTATE_180 ? 180 : o == ExifInterface.ORIENTATION_ROTATE_270 ? 270 : 0;
                            if (deg != 0) {
                                Matrix mx = new Matrix();
                                mx.postRotate(deg);
                                bm = Bitmap.createBitmap(bm, 0, 0, bm.getWidth(), bm.getHeight(), mx, true);
                            }
                        } catch (Throwable ignored) {
                        }
                    }
                    int bw = bm.getWidth(), bh = bm.getHeight();
                    int edge = Math.max(bw, bh);
                    if (edge > 1000) {
                        float k = 1000f / edge;
                        bm = Bitmap.createScaledBitmap(bm, Math.max(1, Math.round(bw * k)), Math.max(1, Math.round(bh * k)), true);
                    }
                    Bitmap flat = Bitmap.createBitmap(bm.getWidth(), bm.getHeight(), Bitmap.Config.ARGB_8888);
                    Canvas cv = new Canvas(flat);
                    cv.drawColor(Color.WHITE); // a see-through PNG would turn black as a JPEG
                    cv.drawBitmap(bm, 0, 0, null);
                    ByteArrayOutputStream jo = new ByteArrayOutputStream();
                    flat.compress(Bitmap.CompressFormat.JPEG, 85, jo);
                    byte[] small = jo.toByteArray();
                    // a small JPEG that is already light stays exactly as it was
                    if (Tagger.isJpeg(orig) && Math.max(w, h) <= 1000 && orig.length <= small.length) small = orig;

                    byte[] full = orig;
                    boolean fullPng = Tagger.isPng(orig);
                    if (!Tagger.isJpeg(orig) && !fullPng) {
                        Bitmap all = BitmapFactory.decodeByteArray(orig, 0, orig.length);
                        ByteArrayOutputStream po = new ByteArrayOutputStream();
                        all.compress(Bitmap.CompressFormat.PNG, 100, po);
                        full = po.toByteArray();
                        fullPng = true;
                    }

                    File dir = exportDir();
                    File[] olds = dir.listFiles();
                    if (olds != null) {
                        for (File x : olds) {
                            if (x.getName().startsWith("cover_")) x.delete();
                        }
                    }
                    long stamp = System.currentTimeMillis(); // a new name every time, so the preview never shows an old picture
                    File ff = new File(dir, "cover_full_" + stamp + (fullPng ? ".png" : ".jpg"));
                    File fs = new File(dir, "cover_small_" + stamp + ".jpg");
                    writeFile(ff, full);
                    writeFile(fs, small);

                    WritableMap m = Arguments.createMap();
                    m.putString("fullPath", ff.getAbsolutePath());
                    m.putDouble("fullBytes", (double) full.length);
                    m.putString("smallPath", fs.getAbsolutePath());
                    m.putDouble("smallBytes", (double) small.length);
                    m.putInt("width", w);
                    m.putInt("height", h);
                    promise.resolve(m);
                } catch (OutOfMemoryError e) {
                    promise.reject("E_COVER", "That picture is too big for this phone. Try a smaller one.");
                } catch (Exception e) {
                    promise.reject("E_COVER", e.getMessage() == null ? "Could not read that picture." : e.getMessage());
                } catch (Throwable e) {
                    promise.reject("E_COVER", "Could not read that picture.");
                }
            }
        });
    }

    // A small tick you can feel (used when a strip snaps into place). Uses the phone's own touch feedback, so it needs no permission.
    @ReactMethod
    public void haptic(final String kind) {
        try {
            final Activity a = getCurrentActivity();
            if (a == null) return;
            final int c = "pick".equals(kind) ? HapticFeedbackConstants.LONG_PRESS : HapticFeedbackConstants.CLOCK_TICK;
            a.runOnUiThread(new Runnable() {
                public void run() {
                    try {
                        a.getWindow().getDecorView().performHapticFeedback(c);
                    } catch (Exception ignored) {
                    }
                }
            });
        } catch (Exception ignored) {
        }
    }

    @ReactMethod
    public void clearExports(Promise promise) {
        try {
            // only the finished songs: the prepared cover pictures stay (the export screen still shows and uses them)
            File[] list = exportDir().listFiles();
            if (list != null) {
                for (File x : list) {
                    if (!x.getName().startsWith("cover_")) x.delete();
                }
            }
        } catch (Exception ignored) {
        }
        promise.resolve(true);
    }

    /** Frees everything held in memory (all opened songs and remembered strip copies). */
    @ReactMethod
    public void release(Promise promise) {
        stopPlayback();
        mix = new MultiMix.Clip[0];
        synchronized (lock) {
            sources.clear();
            sourceByUri.clear();
            cache.clear();
            sourceBytes = 0;
        }
        try { // closing the editor: the cover pictures can go too
            File[] list = exportDir().listFiles();
            if (list != null) {
                for (File x : list) x.delete();
            }
        } catch (Exception ignored) {
        }
        promise.resolve(true);
    }
}
