package com.musicplus.audioedit;

/**
 * The 8D sound for one strip of the editor. It is the SAME engine the player's 8D button uses (EightDDsp.kt),
 * written in Java and run on a finished piece of audio instead of live:
 *
 *  1. Bass (below 150 Hz) is split off and stays in the centre, dry and clean.
 *  2. The rest is placed in a virtual hall: the singer (centre of the song) circles around your head
 *     (tiny time difference + head shadow + front/back brightness for each ear), the band (left/right difference)
 *     stays on the stage in front of you, early reflections bounce off the side walls, and a big hall reverb wraps around you.
 *  3. A limiter keeps loud songs from distorting.
 *
 * Settings are 0..1 like in the player: speed (16 s .. 3 s per turn), intensity, room, reverb.
 * Stereo 16-bit interleaved at 44100 Hz, processed in place. Pure code (no Android), so it is testable on its own.
 */
public final class Eight {
    private Eight() {}

    private static final int SR = MultiMix.SR;

    // 2nd order Butterworth. Two in a row make a Linkwitz-Riley crossover.
    private static final class Biquad {
        double b0 = 1, b1, b2, a1, a2, z1, z2;

        void design(double fc, boolean high) {
            double w = 2.0 * Math.PI * fc / SR;
            double cw = Math.cos(w);
            double alpha = Math.sin(w) / (2.0 * 0.70710678);
            double a0 = 1.0 + alpha;
            if (high) {
                b0 = (1.0 + cw) / 2.0 / a0;
                b1 = -(1.0 + cw) / a0;
            } else {
                b0 = (1.0 - cw) / 2.0 / a0;
                b1 = (1.0 - cw) / a0;
            }
            b2 = b0;
            a1 = -2.0 * cw / a0;
            a2 = (1.0 - alpha) / a0;
        }

        double tick(double x) {
            double y = b0 * x + z1;
            z1 = b1 * x - a1 * y + z2;
            z2 = b2 * x - a2 * y;
            return y;
        }
    }

    // Schroeder all-pass: smears the sound in time without changing its colour
    private static final class Allpass {
        final float[] buf;
        final float g;
        int pos = 0;

        Allpass(int len, float g) {
            this.buf = new float[len];
            this.g = g;
        }

        float tick(float x) {
            float d = buf[pos];
            float w = x + g * d;
            buf[pos] = w;
            pos++;
            if (pos >= buf.length) pos = 0;
            return d - g * w;
        }
    }

    // reads a ring buffer d samples in the past (d may have a fraction)
    private static float readFrac(float[] buf, int writePos, float d) {
        int n = buf.length;
        int di = (int) d;
        float f = d - di;
        int i0 = writePos - di;
        while (i0 < 0) i0 += n;
        int i1 = i0 - 1;
        if (i1 < 0) i1 += n;
        return buf[i0] * (1f - f) + buf[i1] * f;
    }

    private static float soft(float x) {
        float ax = Math.abs(x);
        if (ax < 0.8f) return x;
        return (x > 0f ? 1f : -1f) * (0.8f + 0.2f * (1f - (float) Math.exp(-((ax - 0.8f) * 5f))));
    }

    public static void apply(short[] data, double speedIn, double intensityIn, double roomIn, double reverbIn) {
        final float speed = clamp01(speedIn), inten = clamp01(intensityIn), room = clamp01(roomIn), reverb = clamp01(reverbIn);
        final int frames = data.length / 2;
        final float sr = SR;

        // bass split
        Biquad lowA = new Biquad(), lowB = new Biquad();
        Biquad highLA = new Biquad(), highLB = new Biquad(), highRA = new Biquad(), highRB = new Biquad();
        lowA.design(150.0, false);
        lowB.design(150.0, false);
        highLA.design(150.0, true);
        highLB.design(150.0, true);
        highRA.design(150.0, true);
        highRB.design(150.0, true);

        // the moving singer
        final double period = 16.0 - 13.0 * speed; // seconds for one full turn
        final double step = 2.0 * Math.PI / (sr * period);
        double phase = 0.0;
        float xS = 0f, bS = 0f;
        final float[] monoBuf = new float[(int) (0.002f * sr) + 16];
        int monoPos = 0;
        float earL = 0f, earR = 0f, shelfL = 0f, shelfR = 0f, coefL = 1f, coefR = 1f;
        final float coefShelf = (float) (1.0 - Math.exp(-2.0 * Math.PI * 3500.0 / sr));
        int tick = 0;
        final float maxItd = 0.0007f * sr;
        final float kPan = 0.004f;

        // early reflections
        final int erLen = (int) (0.14f * sr) + 8;
        final float[] erL = new float[erLen], erR = new float[erLen];
        int erPos = 0;
        final float[] erMs = {7.3f, 11.9f, 17.3f, 23.9f, 31.1f, 39.7f, 49.3f, 61.1f};
        final float[] erGain = {0.60f, 0.53f, 0.47f, 0.41f, 0.35f, 0.29f, 0.23f, 0.18f};
        final float erScale = 0.7f + 0.8f * room;
        float erLpL = 0f, erLpR = 0f;
        final float erLpCoef = (float) (1.0 - Math.exp(-2.0 * Math.PI * 5500.0 / sr));

        // hall reverb
        final int preLen = (int) (0.03f * sr) + 8;
        final float[] preBuf = new float[preLen];
        int prePos = 0;
        final float preDelay = 0.026f * sr;
        float inHp = 0f;
        final float inHpCoef = (float) (1.0 - Math.exp(-2.0 * Math.PI * 200.0 / sr));
        final Allpass[] diff = {new Allpass(142, 0.6f), new Allpass(107, 0.6f), new Allpass(379, 0.6f), new Allpass(277, 0.6f)};
        final int[] fdnBase = {1051, 1303, 1523, 1789, 2017, 2297, 2593, 2879};
        final int[] fdnLen = new int[8];
        final float[][] fdnBuf = new float[8][];
        final int[] fdnPos = new int[8];
        final float[] fdnLp = new float[8], fdnG = new float[8], fdnY = new float[8], fdnT = new float[8];
        final double[] modPhase = new double[8], modInc = new double[8];
        final float rt = 0.8f + 2.8f * room; // hall echo time
        for (int i = 0; i < 8; i++) {
            fdnLen[i] = Math.max(64, fdnBase[i]);
            fdnBuf[i] = new float[fdnLen[i] + 48];
            modPhase[i] = i * 0.8;
            modInc[i] = 2.0 * Math.PI * (0.07 + 0.021 * i) / sr;
            float dSec = fdnLen[i] / sr;
            fdnG[i] = (float) Math.pow(10.0, -3.0 * dSec / rt);
        }
        final float modDepth = 3.0f;
        final float damp = 0.14f + 0.14f * room;

        final float wetEr = 0.95f * reverb;
        final float wetLate = 1.5f * reverb;
        final float dryBase = 1f - 0.25f * room;
        final float stage = 0.6f;

        // limiter
        float env = 0f, gainS = 1f;

        for (int i = 0; i < frames; i++) {
            final float l = data[i * 2] / 32768f;
            final float r = data[i * 2 + 1] / 32768f;

            // 1. split the bass off
            final double mn = (l + r) * 0.5 + 1.0e-20;
            final float low = (float) lowB.tick(lowA.tick(mn));
            final float hl = (float) highLB.tick(highLA.tick(l + 1.0e-20));
            final float hr = (float) highRB.tick(highRA.tick(r + 1.0e-20));
            final float mid = (hl + hr) * 0.5f; // the singer
            final float side = (hl - hr) * 0.5f; // the band

            // 2. where is the singer?
            final float xT = (float) Math.sin(phase) * inten; // -1 left .. +1 right
            final float bT = Math.max(0f, -(float) Math.cos(phase)) * inten; // 0 front .. 1 behind
            phase += step;
            if (phase > 2.0 * Math.PI) phase -= 2.0 * Math.PI;
            xS += kPan * (xT - xS);
            bS += kPan * (bT - bS);
            final float x = Math.max(-1f, Math.min(1f, xS));
            final float back = Math.max(0f, Math.min(1f, bS));
            final float ax = Math.abs(x);

            // time difference between the ears (Woodworth head model)
            final float th = (float) Math.asin(x);
            final float itd = maxItd * (th + (float) Math.sin(th)) / (1.5707964f + 1f);
            final float dL = Math.max(0f, itd);
            final float dR = Math.max(0f, -itd);
            monoBuf[monoPos] = mid;
            float eL = readFrac(monoBuf, monoPos, dL);
            float eR = readFrac(monoBuf, monoPos, dR);
            monoPos++;
            if (monoPos >= monoBuf.length) monoPos = 0;

            // head shadow: the far ear loses high notes; behind you is darker for both ears
            if ((tick & 7) == 0) {
                final float backK = 1f - 0.65f * back;
                final float fcNear = 24000f * backK;
                final float fcFar = (24000f - 21500f * ax) * backK;
                final float fcL = x > 0f ? fcFar : fcNear;
                final float fcR = x > 0f ? fcNear : fcFar;
                coefL = Math.min(1f, (float) (1.0 - Math.exp(-2.0 * Math.PI * fcL / sr)));
                coefR = Math.min(1f, (float) (1.0 - Math.exp(-2.0 * Math.PI * fcR / sr)));
            }
            tick++;
            earL += coefL * (eL - earL);
            earR += coefR * (eR - earR);
            eL = earL;
            eR = earR;

            // in front it is a little brighter, and louder when it passes close to an ear
            final float presence = 0.3f * (1f - back);
            shelfL += coefShelf * (eL - shelfL);
            shelfR += coefShelf * (eR - shelfR);
            eL += presence * (eL - shelfL);
            eR += presence * (eR - shelfR);
            final float gDry = dryBase * (0.85f + 0.4f * ax) * (1f - 0.18f * back);
            eL *= gDry;
            eR *= gDry;

            // the band stays on the stage in front
            final float stageSide = side * stage;
            final float dryL = eL + stageSide;
            final float dryR = eR - stageSide;

            // 3. early reflections off the side walls
            erL[erPos] = dryL;
            erR[erPos] = dryR;
            float rl = 0f, rr = 0f;
            for (int k = 0; k < 8; k++) {
                final float dl = erMs[k] * 0.001f * sr * erScale;
                final float dr = dl * 1.07f + 0.0004f * sr;
                final float g = erGain[k];
                if ((k & 1) == 0) {
                    rl += g * readFrac(erR, erPos, dl);
                    rr += g * readFrac(erL, erPos, dr);
                } else {
                    rl += g * readFrac(erL, erPos, dl);
                    rr += g * readFrac(erR, erPos, dr);
                }
            }
            erPos++;
            if (erPos >= erLen) erPos = 0;
            erLpL += erLpCoef * (rl - erLpL);
            erLpR += erLpCoef * (rr - erLpR);

            // 4. the hall (late reverb)
            final float send = (dryL + dryR) * 0.5f;
            preBuf[prePos] = send;
            float rin = readFrac(preBuf, prePos, preDelay);
            prePos++;
            if (prePos >= preLen) prePos = 0;
            inHp += inHpCoef * (rin - inHp);
            rin -= inHp; // no bass in the reverb
            for (Allpass a : diff) rin = a.tick(rin);

            float outL = 0f, outR = 0f;
            for (int k = 0; k < 8; k++) {
                final float[] buf = fdnBuf[k];
                final float d = fdnLen[k] + modDepth * (float) Math.sin(modPhase[k]);
                modPhase[k] += modInc[k];
                final float y = readFrac(buf, fdnPos[k], d);
                fdnY[k] = y;
                fdnLp[k] = y * (1f - damp) + fdnLp[k] * damp + 1.0e-15f;
                fdnT[k] = fdnLp[k] * fdnG[k];
            }
            // mix the 8 lines together (Hadamard)
            for (int h = 1; h < 8; h *= 2) {
                for (int a = 0; a < 8; a += h * 2) {
                    for (int j = a; j < a + h; j++) {
                        final float p = fdnT[j];
                        final float q = fdnT[j + h];
                        fdnT[j] = p + q;
                        fdnT[j + h] = p - q;
                    }
                }
            }
            for (int k = 0; k < 8; k++) {
                final float[] buf = fdnBuf[k];
                buf[fdnPos[k]] = fdnT[k] * 0.35355339f + rin * 0.35f;
                fdnPos[k]++;
                if (fdnPos[k] >= buf.length) fdnPos[k] = 0;
                final float y = fdnY[k];
                if ((k & 1) == 0) outL += y;
                else outL -= y;
                if ((k & 2) == 0) outR += y;
                else outR -= y;
            }
            outL *= 0.35f;
            outR *= 0.35f;

            // 5. stage + hall + clean bass
            float oL = dryL + erLpL * wetEr + outL * wetLate + low;
            float oR = dryR + erLpR * wetEr + outR * wetLate + low;

            // 6. limiter
            final float pk = Math.max(Math.abs(oL), Math.abs(oR));
            env = pk > env ? pk : env + (pk - env) * 0.0003f;
            final float gT = env > 0.85f ? 0.85f / env : 1f;
            gainS += (gT - gainS) * (gT < gainS ? 0.35f : 0.0008f);
            oL = soft(oL * gainS);
            oR = soft(oR * gainS);

            data[i * 2] = (short) Math.max(-32768, Math.min(32767, Math.round(oL * 32767f)));
            data[i * 2 + 1] = (short) Math.max(-32768, Math.min(32767, Math.round(oR * 32767f)));
        }
    }

    private static float clamp01(double v) {
        return (float) Math.max(0.0, Math.min(1.0, v));
    }
}
