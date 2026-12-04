package com.musicplus.audioedit;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.List;

/**
 * Writes song details (title, artist, ...) and cover art INTO a finished file, the way other music apps do:
 *  - M4A: the standard iTunes atoms (moov/udta/meta/ilst: (c)nam, (c)ART, (c)alb, aART, (c)gen, (c)day, trkn, (c)wrt, (c)cmt, covr).
 *  - WAV: a LIST/INFO chunk plus an "id3 " chunk holding an ID3v2.3 tag (with the picture as an APIC frame).
 * The audio itself is never touched. Pure code (no Android), so it is testable on its own.
 */
public final class Tagger {
    private Tagger() {}

    public static final class Meta {
        public String title, artist, album, albumArtist, genre, year, track, composer, comment;
        public byte[] cover; // JPEG or PNG bytes, or null

        public boolean isEmpty() {
            return blank(title) && blank(artist) && blank(album) && blank(albumArtist) && blank(genre) && blank(year) && blank(track) && blank(composer) && blank(comment) && cover == null;
        }
    }

    private static final Charset UTF8 = Charset.forName("UTF-8");
    private static final Charset UTF16LE = Charset.forName("UTF-16LE");
    private static final Charset LATIN1 = Charset.forName("ISO-8859-1");

    private static boolean blank(String s) {
        return s == null || s.trim().length() == 0;
    }

    public static boolean isPng(byte[] b) {
        return b != null && b.length > 8 && (b[0] & 0xFF) == 0x89 && b[1] == 'P' && b[2] == 'N' && b[3] == 'G';
    }

    public static boolean isJpeg(byte[] b) {
        return b != null && b.length > 3 && (b[0] & 0xFF) == 0xFF && (b[1] & 0xFF) == 0xD8;
    }

    // ------------------------------------------------------------------ small byte helpers

    private static byte[] i32(long v) {
        return new byte[]{(byte) (v >> 24), (byte) (v >> 16), (byte) (v >> 8), (byte) v};
    }

    private static byte[] concat(byte[]... parts) {
        int n = 0;
        for (byte[] p : parts) n += p.length;
        byte[] out = new byte[n];
        int o = 0;
        for (byte[] p : parts) {
            System.arraycopy(p, 0, out, o, p.length);
            o += p.length;
        }
        return out;
    }

    private static byte[] type4(String t) {
        byte[] b = new byte[4];
        for (int i = 0; i < 4; i++) b[i] = (byte) t.charAt(i); // chars up to 0xFF map straight to a byte
        return b;
    }

    // ================================================================== M4A

    private static byte[] box(String type, byte[]... parts) {
        byte[] body = concat(parts);
        return concat(i32(8 + body.length), type4(type), body);
    }

    private static byte[] dataBox(int flags, byte[] payload) {
        return box("data", i32(flags), i32(0), payload);
    }

    private static byte[] textItem(String type, String text) {
        return box(type, dataBox(1, text.getBytes(UTF8)));
    }

    private static int toInt(String s, int def) {
        try {
            return Integer.parseInt(s.trim());
        } catch (Exception e) {
            return def;
        }
    }

    private static byte[] buildIlst(Meta m) {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        try {
            if (!blank(m.title)) o.write(textItem("\u00A9nam", m.title.trim()));
            if (!blank(m.artist)) o.write(textItem("\u00A9ART", m.artist.trim()));
            if (!blank(m.album)) o.write(textItem("\u00A9alb", m.album.trim()));
            if (!blank(m.albumArtist)) o.write(textItem("aART", m.albumArtist.trim()));
            if (!blank(m.genre)) o.write(textItem("\u00A9gen", m.genre.trim()));
            if (!blank(m.year)) o.write(textItem("\u00A9day", m.year.trim()));
            if (!blank(m.composer)) o.write(textItem("\u00A9wrt", m.composer.trim()));
            if (!blank(m.comment)) o.write(textItem("\u00A9cmt", m.comment.trim()));
            if (!blank(m.track)) {
                String t = m.track.trim();
                int slash = t.indexOf('/');
                int no = toInt(slash >= 0 ? t.substring(0, slash) : t, 0);
                int of = slash >= 0 ? toInt(t.substring(slash + 1), 0) : 0;
                if (no > 0) {
                    byte[] v = new byte[]{0, 0, (byte) (no >> 8), (byte) no, (byte) (of >> 8), (byte) of, 0, 0};
                    o.write(box("trkn", dataBox(0, v)));
                }
            }
            if (m.cover != null && m.cover.length > 0) {
                o.write(box("covr", dataBox(isPng(m.cover) ? 14 : 13, m.cover)));
            }
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
        return box("ilst", o.toByteArray());
    }

    private static byte[] buildUdta(Meta m) {
        byte[] hdlr = box("hdlr", i32(0), i32(0), type4("mdir"), type4("appl"), i32(0), i32(0), new byte[]{0});
        byte[] meta = box("meta", i32(0), hdlr, buildIlst(m));
        return box("udta", meta);
    }

    private static final class Atom {
        long off, size;
        int hdr;
        String type;
    }

    private static List<Atom> topLevel(RandomAccessFile f) throws IOException {
        List<Atom> list = new ArrayList<Atom>();
        long len = f.length();
        long pos = 0;
        byte[] h = new byte[16];
        while (pos + 8 <= len) {
            f.seek(pos);
            f.readFully(h, 0, 8);
            long size = ((h[0] & 0xFFL) << 24) | ((h[1] & 0xFFL) << 16) | ((h[2] & 0xFFL) << 8) | (h[3] & 0xFFL);
            int hdr = 8;
            if (size == 1) {
                f.readFully(h, 8, 8);
                size = 0;
                for (int i = 8; i < 16; i++) size = (size << 8) | (h[i] & 0xFFL);
                hdr = 16;
            } else if (size == 0) {
                size = len - pos;
            }
            if (size < hdr || pos + size > len) throw new IOException("This is not a valid M4A file.");
            Atom a = new Atom();
            a.off = pos;
            a.size = size;
            a.hdr = hdr;
            a.type = new String(h, 4, 4, LATIN1);
            list.add(a);
            pos += size;
        }
        return list;
    }

    private static long u32(byte[] b, int o) {
        return ((b[o] & 0xFFL) << 24) | ((b[o + 1] & 0xFFL) << 16) | ((b[o + 2] & 0xFFL) << 8) | (b[o + 3] & 0xFFL);
    }

    private static void put32(byte[] b, int o, long v) {
        b[o] = (byte) (v >> 24);
        b[o + 1] = (byte) (v >> 16);
        b[o + 2] = (byte) (v >> 8);
        b[o + 3] = (byte) v;
    }

    // If audio data sits after the moov atom, every "where is the audio" number in it must move by the size change.
    private static void shiftOffsets(byte[] b, int start, int end, long moovOff, long delta) throws IOException {
        int p = start;
        while (p + 8 <= end) {
            long size = u32(b, p);
            if (size < 8 || p + size > end) return;
            String t = new String(b, p + 4, 4, LATIN1);
            int next = (int) (p + size);
            if (t.equals("trak") || t.equals("mdia") || t.equals("minf") || t.equals("stbl")) {
                shiftOffsets(b, p + 8, next, moovOff, delta);
            } else if (t.equals("stco")) {
                long count = u32(b, p + 12);
                for (long i = 0; i < count; i++) {
                    int o = (int) (p + 16 + i * 4);
                    long v = u32(b, o);
                    if (v >= moovOff) {
                        v += delta;
                        if (v > 0xFFFFFFFFL || v < 0) throw new IOException("This file is too big to tag.");
                        put32(b, o, v);
                    }
                }
            } else if (t.equals("co64")) {
                long count = u32(b, p + 12);
                for (long i = 0; i < count; i++) {
                    int o = (int) (p + 16 + i * 8);
                    long v = (u32(b, o) << 32) | u32(b, o + 4);
                    if (v >= moovOff) {
                        v += delta;
                        put32(b, o, v >>> 32);
                        put32(b, o + 4, v & 0xFFFFFFFFL);
                    }
                }
            }
            p = next;
        }
    }

    /** Adds the details and the cover to an .m4a file (changes the file in place). */
    public static void tagM4a(File file, Meta m) throws IOException {
        if (m == null || m.isEmpty()) return;
        File tmp = new File(file.getParentFile(), file.getName() + ".tagging");
        RandomAccessFile in = new RandomAccessFile(file, "r");
        try {
            List<Atom> atoms = topLevel(in);
            Atom moov = null;
            for (Atom a : atoms) if (a.type.equals("moov")) moov = a;
            if (moov == null) throw new IOException("This is not a valid M4A file.");
            if (moov.size > 64L * 1024 * 1024) throw new IOException("This file is too big to tag.");

            byte[] old = new byte[(int) moov.size];
            in.seek(moov.off);
            in.readFully(old);

            // keep everything in moov except an old udta, then add ours
            ByteArrayOutputStream kids = new ByteArrayOutputStream();
            int p = moov.hdr;
            while (p + 8 <= old.length) {
                long size = u32(old, p);
                if (size < 8 || p + size > old.length) throw new IOException("This is not a valid M4A file.");
                String t = new String(old, p + 4, 4, LATIN1);
                if (!t.equals("udta")) kids.write(old, p, (int) size);
                p += (int) size;
            }
            byte[] moovNew = box("moov", kids.toByteArray(), buildUdta(m));
            long delta = moovNew.length - moov.size;
            if (delta != 0) shiftOffsets(moovNew, 8, moovNew.length, moov.off, delta);

            RandomAccessFile out = new RandomAccessFile(tmp, "rw");
            try {
                out.setLength(0);
                copy(in, 0, moov.off, out);
                out.write(moovNew);
                copy(in, moov.off + moov.size, in.length() - (moov.off + moov.size), out);
            } finally {
                out.close();
            }
        } catch (IOException e) {
            tmp.delete();
            throw e;
        } finally {
            in.close();
        }
        if (!file.delete() || !tmp.renameTo(file)) {
            tmp.delete();
            throw new IOException("Could not finish tagging the file.");
        }
    }

    private static void copy(RandomAccessFile in, long from, long count, RandomAccessFile out) throws IOException {
        byte[] buf = new byte[1 << 16];
        in.seek(from);
        long left = count;
        while (left > 0) {
            int n = in.read(buf, 0, (int) Math.min(buf.length, left));
            if (n < 0) throw new IOException("Unexpected end of file.");
            out.write(buf, 0, n);
            left -= n;
        }
    }

    // ================================================================== WAV

    private static byte[] le32(long v) {
        return new byte[]{(byte) v, (byte) (v >> 8), (byte) (v >> 16), (byte) (v >> 24)};
    }

    private static byte[] riffChunk(String id, byte[] body) {
        byte[] pad = (body.length & 1) == 1 ? new byte[]{0} : new byte[0];
        return concat(type4(id), le32(body.length), body, pad);
    }

    private static void infoItem(ByteArrayOutputStream o, String id, String v) throws IOException {
        if (blank(v)) return;
        byte[] s = v.trim().getBytes(UTF8);
        o.write(riffChunk(id, concat(s, new byte[]{0})));
    }

    private static byte[] id3Frame(String id, byte[] body) {
        return concat(type4(id), i32(body.length), new byte[]{0, 0}, body);
    }

    private static byte[] utf16(String s) {
        return concat(new byte[]{(byte) 0xFF, (byte) 0xFE}, s.getBytes(UTF16LE), new byte[]{0, 0});
    }

    private static void id3Text(ByteArrayOutputStream o, String id, String v) throws IOException {
        if (blank(v)) return;
        o.write(id3Frame(id, concat(new byte[]{1}, utf16(v.trim()))));
    }

    private static byte[] buildId3(Meta m) throws IOException {
        ByteArrayOutputStream f = new ByteArrayOutputStream();
        id3Text(f, "TIT2", m.title);
        id3Text(f, "TPE1", m.artist);
        id3Text(f, "TALB", m.album);
        id3Text(f, "TPE2", m.albumArtist);
        id3Text(f, "TCON", m.genre);
        id3Text(f, "TYER", m.year);
        id3Text(f, "TRCK", m.track);
        id3Text(f, "TCOM", m.composer);
        if (!blank(m.comment)) {
            f.write(id3Frame("COMM", concat(new byte[]{1}, "eng".getBytes(LATIN1), new byte[]{(byte) 0xFF, (byte) 0xFE, 0, 0}, utf16(m.comment.trim()))));
        }
        if (m.cover != null && m.cover.length > 0) {
            String mime = isPng(m.cover) ? "image/png" : "image/jpeg";
            f.write(id3Frame("APIC", concat(new byte[]{0}, mime.getBytes(LATIN1), new byte[]{0, 3, 0}, m.cover)));
        }
        byte[] frames = f.toByteArray();
        int sz = frames.length; // the tag size is "syncsafe": 7 bits per byte
        byte[] ss = new byte[]{(byte) ((sz >> 21) & 0x7F), (byte) ((sz >> 14) & 0x7F), (byte) ((sz >> 7) & 0x7F), (byte) (sz & 0x7F)};
        return concat(new byte[]{'I', 'D', '3', 3, 0, 0}, ss, frames);
    }

    /** Adds the details and the cover to a .wav file (changes the file in place). */
    public static void tagWav(File file, Meta m) throws IOException {
        if (m == null || m.isEmpty()) return;
        RandomAccessFile f = new RandomAccessFile(file, "rw");
        try {
            byte[] h = new byte[12];
            f.readFully(h);
            if (h[0] != 'R' || h[1] != 'I' || h[2] != 'F' || h[3] != 'F' || h[8] != 'W' || h[9] != 'A' || h[10] != 'V' || h[11] != 'E') {
                throw new IOException("This is not a valid WAV file.");
            }
            ByteArrayOutputStream info = new ByteArrayOutputStream();
            info.write(type4("INFO"));
            infoItem(info, "INAM", m.title);
            infoItem(info, "IART", m.artist);
            infoItem(info, "IPRD", m.album);
            infoItem(info, "IGNR", m.genre);
            infoItem(info, "ICRD", m.year);
            infoItem(info, "ICMT", m.comment);
            infoItem(info, "ITRK", m.track);
            byte[] list = info.size() > 4 ? riffChunk("LIST", info.toByteArray()) : new byte[0];
            byte[] id3 = riffChunk("id3 ", buildId3(m));

            long end = f.length();
            if ((end & 1) == 1) { // chunks start on even positions
                f.seek(end);
                f.write(0);
                end++;
            }
            f.seek(end);
            f.write(list);
            f.write(id3);
            long total = f.length();
            if (total - 8 > 0xFFFFFFFFL) throw new IOException("This file is too big to tag.");
            f.seek(4);
            f.write(le32(total - 8));
        } finally {
            f.close();
        }
    }
}
