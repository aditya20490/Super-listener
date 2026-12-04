package com.musicplus.audioedit;

/**
 * The maths of the multi-strip editor. Pure code (no Android), so it can be tested on its own.
 *
 * All audio here is 16-bit STEREO interleaved at SR (44100 Hz): frame f is d[2f] (left) and d[2f+1] (right).
 *
 *  - process(): turns the part [in, out) of a source into what one strip sounds like (reverse, speed, pitch, bass, treble, 8D).
 *  - mix():     adds all strips together for a stretch of the timeline (volume, pan, layer mute/solo, fades).
 */
public final class MultiMix {
    private MultiMix() {}

    public static final int SR = 44100;

    // ------------------------------------------------------------------ what a strip looks like to the mixer

    public static final class Clip {
        public short[] data; // shared source audio, or this strip's own processed copy
        public int off; // first frame of this strip inside data
        public int len; // length of this strip in frames
        public long start; // where it sits on the timeline, in frames
        public float gL = 1f, gR = 1f; // volume x pan x layer volume
        public int fadeIn, fadeOut; // frames
        public boolean audible = true; // false when its layer is muted (or another layer is solo)
    }

    public static long totalFrames(Clip[] clips) {
        long end = 0;
        for (Clip c : clips) end = Math.max(end, c.start + c.len);
        return end;
    }

    /** Mixes n frames of the timeline, beginning at frame 'from', into out (length n * 2). */
    public static void mix(Clip[] clips, long from, int n, short[] out, float[] acc) {
        java.util.Arrays.fill(acc, 0, n * 2, 0f);
        long to = from + n;
        for (Clip c : clips) {
            if (!c.audible || c.len <= 0 || c.data == null) continue;
            long a = Math.max(from, c.start);
            long b = Math.min(to, c.start + c.len);
            if (b <= a) continue;
            for (long f = a; f < b; f++) {
                int local = (int) (f - c.start);
                float g = 1f;
                if (c.fadeIn > 0 && local < c.fadeIn) g = (local + 0.5f) / c.fadeIn;
                int fromEnd = c.len - local;
                if (c.fadeOut > 0 && fromEnd <= c.fadeOut) g *= (fromEnd - 0.5f) / c.fadeOut;
                int si = (c.off + local) * 2;
                int oi = (int) (f - from) * 2;
                acc[oi] += c.data[si] * c.gL * g;
                acc[oi + 1] += c.data[si + 1] * c.gR * g;
            }
        }
        for (int i = 0; i < n * 2; i++) out[i] = soft(acc[i]);
    }

    // Quiet sound passes straight through; only peaks above about -2.5 dB are gently squeezed so overlapping strips do not crackle.
    private static short soft(float v) {
        float a = Math.abs(v);
        if (a <= 24000f) return (short) Math.round(v);
        float knee = 32767f - 24000f;
        float o = 24000f + knee * (float) Math.tanh((a - 24000f) / knee);
        return (short) Math.round(v < 0 ? -o : o);
    }

    // ------------------------------------------------------------------ one strip: reverse, speed, pitch, EQ

    /** True when the strip needs its own processed copy (otherwise it can just point into the source). */
    public static boolean needsProcessing(boolean reverse, double speed, boolean keepPitch, double semis, double bassDb, double trebleDb, boolean eight) {
        double[] r = ratios(speed, keepPitch, semis);
        return eight || reverse || Math.abs(r[0] - 1) > 1e-4 || Math.abs(r[1] - 1) > 1e-4 || Math.abs(bassDb) > 0.05 || Math.abs(trebleDb) > 0.05;
    }

    /** { P, S }: P = how much the pitch is raised (resample factor), S = how much it must be stretched to land on the right length. */
    private static double[] ratios(double speed, boolean keepPitch, double semis) {
        speed = Math.max(0.25, Math.min(4.0, speed));
        double p = Math.pow(2.0, semis / 12.0) * (keepPitch ? 1.0 : speed);
        return new double[]{p, p / speed};
    }

    /** Length in frames that process() gives for n source frames. */
    public static int outFrames(int n, double speed) {
        speed = Math.max(0.25, Math.min(4.0, speed));
        return (int) Math.max(1, Math.round(n / speed));
    }

    /** The processed copy of [inFrame, outFrame) of src. Never changes src. */
    public static short[] process(short[] src, int srcFrames, int inFrame, int outFrame, boolean reverse, double speed, boolean keepPitch, double semis, double bassDb, double trebleDb,
                                  boolean eight, double e8Speed, double e8Intensity, double e8Room, double e8Reverb) {
        int a = Math.max(0, Math.min(srcFrames - 1, inFrame));
        int b = Math.max(a + 1, Math.min(srcFrames, outFrame));
        int n = b - a;
        short[] x = new short[n * 2];
        System.arraycopy(src, a * 2, x, 0, n * 2);
        if (reverse) {
            for (int i = 0, j = n - 1; i < j; i++, j--) {
                short l = x[i * 2], r = x[i * 2 + 1];
                x[i * 2] = x[j * 2];
                x[i * 2 + 1] = x[j * 2 + 1];
                x[j * 2] = l;
                x[j * 2 + 1] = r;
            }
        }
        double[] pr = ratios(speed, keepPitch, semis);
        if (Math.abs(pr[0] - 1) > 1e-4) {
            x = resample(x, pr[0]);
        }
        if (Math.abs(pr[1] - 1) > 1e-4) {
            x = stretch(x, pr[1]);
        }
        if (Math.abs(bassDb) > 0.05) biquad(x, shelf(true, 120.0, bassDb));
        if (Math.abs(trebleDb) > 0.05) biquad(x, shelf(false, 6000.0, trebleDb));
        if (eight) Eight.apply(x, e8Speed, e8Intensity, e8Room, e8Reverb);
        return x;
    }

    private static short clip16(double v) {
        if (v > 32767.0) return 32767;
        if (v < -32768.0) return -32768;
        return (short) Math.round(v);
    }

    /** Plays the audio 'rate' times faster, like a tape (pitch moves with it). Cubic interpolation. */
    static short[] resample(short[] x, double rate) {
        int n = x.length / 2;
        int m = (int) Math.max(1, Math.floor(n / rate));
        short[] y = new short[m * 2];
        for (int k = 0; k < m; k++) {
            double p = k * rate;
            int i0 = (int) p;
            double fr = p - i0;
            int im = Math.max(0, i0 - 1);
            int i1 = Math.min(n - 1, i0 + 1);
            int i2 = Math.min(n - 1, i0 + 2);
            i0 = Math.min(n - 1, i0);
            for (int c = 0; c < 2; c++) {
                double y0 = x[im * 2 + c], y1 = x[i0 * 2 + c], y2 = x[i1 * 2 + c], y3 = x[i2 * 2 + c];
                double v = y1 + 0.5 * fr * (y2 - y0 + fr * (2.0 * y0 - 5.0 * y1 + 4.0 * y2 - y3 + fr * (3.0 * (y1 - y2) + y3 - y0)));
                y[k * 2 + c] = clip16(v);
            }
        }
        return y;
    }

    /**
     * Makes the audio S times longer (S > 1 = slower) WITHOUT changing its pitch (WSOLA: overlapping pieces are
     * slid a few milliseconds each way until their waveforms line up, then blended).
     */
    static short[] stretch(short[] x, double S) {
        final int n = x.length / 2;
        final int N = 2048; // piece length
        final int Hs = N / 2; // distance between pieces in the result
        final int tol = 441; // how far (frames, about 10 ms) a piece may slide
        final int Lc = 512; // how much is compared
        final double Ha = Hs / S; // distance between pieces in the source
        final int m = (int) Math.max(1, Math.round(n * S));
        short[] y = new short[m * 2];
        float[] win = new float[N];
        for (int i = 0; i < N; i++) win[i] = (float) (0.5 - 0.5 * Math.cos(2.0 * Math.PI * i / N));

        int prev = 0;
        for (int k = 0; ; k++) {
            int outPos = k * Hs;
            if (outPos >= m) break;
            int nominal = (int) Math.round(k * Ha);
            int pos = nominal;
            if (k > 0) {
                int want = prev + Hs; // where the last piece would have gone on
                int lo = Math.max(0, nominal - tol);
                int hi = Math.min(n - 1, nominal + tol);
                if (hi > lo) pos = bestMatch(x, n, want, lo, hi, Lc);
            }
            for (int i = 0; i < N; i++) {
                int o = outPos + i;
                if (o >= m) break;
                int s = pos + i;
                if (s >= n) break;
                float w = win[i];
                int oi = o * 2;
                int sl = x[s * 2], sr = x[s * 2 + 1];
                y[oi] = (short) Math.max(-32768, Math.min(32767, y[oi] + Math.round(sl * w)));
                y[oi + 1] = (short) Math.max(-32768, Math.min(32767, y[oi + 1] + Math.round(sr * w)));
            }
            prev = pos;
            if (pos >= n - 1 && nominal > n + N) break;
        }
        return y;
    }

    // The start (between lo and hi) whose next Lc frames look most like the frames at 'want'. Coarse first, then fine.
    private static int bestMatch(short[] x, int n, int want, int lo, int hi, int Lc) {
        int best = (lo + hi) / 2;
        long bestCost = Long.MAX_VALUE;
        for (int p = lo; p <= hi; p += 8) {
            long c = cost(x, n, want, p, Lc, 4);
            if (c < bestCost) {
                bestCost = c;
                best = p;
            }
        }
        int fl = Math.max(lo, best - 8), fh = Math.min(hi, best + 8);
        for (int p = fl; p <= fh; p++) {
            long c = cost(x, n, want, p, Lc, 2);
            if (c < bestCost) {
                bestCost = c;
                best = p;
            }
        }
        return best;
    }

    private static long cost(short[] x, int n, int want, int p, int Lc, int step) {
        long s = 0;
        for (int i = 0; i < Lc; i += step) {
            int a = want + i, b = p + i;
            int va = a < n ? x[a * 2] + x[a * 2 + 1] : 0;
            int vb = b < n ? x[b * 2] + x[b * 2 + 1] : 0;
            s += Math.abs(va - vb);
        }
        return s;
    }

    // ---- bass / treble: a gentle shelf filter (RBJ cookbook), run on both channels, in place

    private static double[] shelf(boolean low, double f0, double gainDb) {
        double A = Math.pow(10.0, gainDb / 40.0);
        double w0 = 2.0 * Math.PI * f0 / SR;
        double cs = Math.cos(w0), sn = Math.sin(w0);
        double alpha = sn / 2.0 * Math.sqrt(2.0);
        double tsa = 2.0 * Math.sqrt(A) * alpha;
        double b0, b1, b2, a0, a1, a2;
        if (low) {
            b0 = A * ((A + 1) - (A - 1) * cs + tsa);
            b1 = 2 * A * ((A - 1) - (A + 1) * cs);
            b2 = A * ((A + 1) - (A - 1) * cs - tsa);
            a0 = (A + 1) + (A - 1) * cs + tsa;
            a1 = -2 * ((A - 1) + (A + 1) * cs);
            a2 = (A + 1) + (A - 1) * cs - tsa;
        } else {
            b0 = A * ((A + 1) + (A - 1) * cs + tsa);
            b1 = -2 * A * ((A - 1) + (A + 1) * cs);
            b2 = A * ((A + 1) + (A - 1) * cs - tsa);
            a0 = (A + 1) - (A - 1) * cs + tsa;
            a1 = 2 * ((A - 1) - (A + 1) * cs);
            a2 = (A + 1) - (A - 1) * cs - tsa;
        }
        return new double[]{b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0};
    }

    private static void biquad(short[] x, double[] k) {
        int n = x.length / 2;
        for (int c = 0; c < 2; c++) {
            double x1 = 0, x2 = 0, y1 = 0, y2 = 0;
            for (int i = 0; i < n; i++) {
                double in = x[i * 2 + c];
                double out = k[0] * in + k[1] * x1 + k[2] * x2 - k[3] * y1 - k[4] * y2;
                x2 = x1;
                x1 = in;
                y2 = y1;
                y1 = out;
                x[i * 2 + c] = clip16(out);
            }
        }
    }

    // ------------------------------------------------------------------ waveform for the strips

    /** A 0..255 loudness value for every 1/perSec of a second (used to draw the strips). */
    public static int[] peaks(short[] d, int frames, int perSec) {
        int n = (int) Math.max(1, (long) frames * perSec / SR);
        int[] out = new int[n];
        for (int i = 0; i < n; i++) {
            int a = (int) ((long) frames * i / n);
            int b = (int) ((long) frames * (i + 1) / n);
            if (b <= a) b = Math.min(frames, a + 1);
            int p = 0;
            int step = Math.max(1, (b - a) / 48);
            for (int f = a; f < b; f += step) {
                int v = Math.max(Math.abs((int) d[f * 2]), Math.abs((int) d[f * 2 + 1]));
                if (v > p) p = v;
            }
            out[i] = Math.min(255, p / 128);
        }
        return out;
    }

    // ------------------------------------------------------------------ turning any decoded audio into stereo at SR

    /** Mono or stereo audio at any sample rate -> stereo at SR. */
    public static short[] toStereoSr(short[] d, int channels, int rate) {
        int n = d.length / channels;
        short[] st;
        if (channels == 2) {
            st = d;
        } else {
            st = new short[n * 2];
            for (int i = 0; i < n; i++) {
                st[i * 2] = d[i];
                st[i * 2 + 1] = d[i];
            }
        }
        if (rate == SR) return st;
        return resample(st, rate / (double) SR);
    }
}
