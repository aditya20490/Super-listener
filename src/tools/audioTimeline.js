/*
 * The brains of the multi-strip Audio Editor (AudioEditorScreen.js). Plain code, no React and no phone parts, so it can be tested on its own.
 *
 * The project is { clips: [...], layers: [...] }.
 *  - A LAYER is one row of the timeline. The first layer in the list is the top row (the "front").
 *  - A CLIP is one audio strip. It plays part of a song: from `in` to `out` (seconds inside the song), starting at `start` on
 *    the timeline, at `speed`. Its length on the timeline is (out - in) / speed.
 * Every function returns a NEW project and never changes the one it is given, so undo is just going back to an older one.
 */

// ---------- look ----------

// The strip colours (the Look button). The first one is the plain grey a new project starts with.
export const PALETTE = [
  { id: 'gray', name: 'Grey', bar: '#3c3c3e', wave: '#c9c9cc' },
  { id: 'teal', name: 'Teal', bar: '#0e9aa0', wave: '#b9ece8' },
  { id: 'purple', name: 'Purple', bar: '#8e35a8', wave: '#ebcdf3' },
  { id: 'blue', name: 'Blue', bar: '#1f6fdc', wave: '#c5d9ff' },
  { id: 'orange', name: 'Orange', bar: '#ff6f00', wave: '#ffd4ae' },
  { id: 'green', name: 'Green', bar: '#5ba847', wave: '#d4eecb' },
  { id: 'pink', name: 'Pink', bar: '#d9427c', wave: '#ffd0e1' },
  { id: 'red', name: 'Red', bar: '#d63a34', wave: '#ffd2cf' },
  { id: 'yellow', name: 'Yellow', bar: '#c99a06', wave: '#fff1bd' },
];

export function colorOf(id) {
  for (let i = 0; i < PALETTE.length; i++) if (PALETTE[i].id === id) return PALETTE[i];
  return PALETTE[0];
}

// ---------- sizes (in dp) ----------

export const G = {
  ROW_H: 51, // one layer (strip 46 + gap 5)
  STRIP_H: 46,
  TOP_PAD: 8, // space above the first layer
  RULER_H: 26,
  HANDLE_W: 16, // the white trim handles you see (thin)
  FRAME: 2, // thickness of the white frame around the chosen strip
  HANDLE_HIT: 34, // how far out you can touch to grab a handle (bigger than you see: 48 dp is the usual finger size)
  SNAP_DP: 10, // magnet: how close, on screen, before something grabs
  MIN_PPS: 10, // dp per second, zoomed out
  MAX_PPS: 260, // zoomed in
  DEFAULT_PPS: 78,
  BAR_PITCH: 4, // one waveform bar every 4 dp
  BAR_W: 2.5,
  MIN_LEN: 0.1, // shortest a strip may be trimmed to, in seconds
};

// ---------- small helpers ----------

let counter = 1;
export function newId(prefix) {
  counter += 1;
  return prefix + counter.toString(36) + Math.random().toString(36).slice(2, 6);
}

export function clipLen(c) {
  return Math.max(0.02, (c.out - c.in) / (c.speed || 1));
}

export function clipEnd(c) {
  return c.start + clipLen(c);
}

export function projectEnd(p) {
  let e = 0;
  for (let i = 0; i < p.clips.length; i++) e = Math.max(e, clipEnd(p.clips[i]));
  return e;
}

export function clock(sec) {
  sec = Math.max(0, Math.floor(isFinite(sec) ? sec : 0));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
}

export function fmtLong(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return (h > 0 ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
}

export const emptyProject = () => ({ clips: [], layers: [] });

export function layerIndex(p, layerId) {
  for (let i = 0; i < p.layers.length; i++) if (p.layers[i].id === layerId) return i;
  return -1;
}

export function findClip(p, id) {
  for (let i = 0; i < p.clips.length; i++) if (p.clips[i].id === id) return p.clips[i];
  return null;
}

function newLayer() {
  return { id: newId('L'), mute: false, solo: false, vol: 1 };
}

export function makeClip(src, extra) {
  return Object.assign(
    {
      id: newId('c'),
      sid: src.sid,
      title: src.title,
      layer: '',
      start: 0,
      in: 0,
      out: src.duration,
      vol: 100, // percent
      speed: 1,
      keep: true, // keep the pitch when the speed changes
      pitch: 0, // semitones
      bass: 0, // dB
      treble: 0, // dB
      pan: 0, // -1 (left) .. 1 (right)
      fadeIn: 0,
      fadeOut: 0,
      rev: false,
      eight: false, // 8D: the sound circles around your head (the same engine as the player's 8D button)
      e8speed: 0.5, // 0..1, the same defaults as the player
      e8int: 0.85,
      e8room: 0.65,
      e8rev: 0.6,
      color: 'gray',
    },
    extra || {}
  );
}

// Remove layers that have no strips left.
export function pruneLayers(p) {
  const used = {};
  p.clips.forEach((c) => {
    used[c.layer] = true;
  });
  return { clips: p.clips, layers: p.layers.filter((l) => used[l.id]) };
}

function replaceClip(p, id, fn) {
  return { clips: p.clips.map((c) => (c.id === id ? fn(c) : c)), layers: p.layers };
}

export function patchClip(p, id, patch) {
  return replaceClip(p, id, (c) => Object.assign({}, c, patch));
}

// ---------- adding ----------

// "Add": the new strip goes in a NEW layer on top (the front), starting where the playhead is.
export function addInFront(p, clip, at) {
  const l = newLayer();
  const c = Object.assign({}, clip, { layer: l.id, start: Math.max(0, at) });
  return { project: { clips: p.clips.concat([c]), layers: [l].concat(p.layers) }, id: c.id };
}

// "Overlay": the new strip goes in a NEW layer directly below the chosen strip, lined up with its start.
export function addBelow(p, refId, clip) {
  const ref = findClip(p, refId);
  if (!ref) return addInFront(p, clip, 0);
  const li = layerIndex(p, ref.layer);
  const l = newLayer();
  const c = Object.assign({}, clip, { layer: l.id, start: ref.start });
  const layers = p.layers.slice();
  layers.splice(li + 1, 0, l);
  return { project: { clips: p.clips.concat([c]), layers: layers }, id: c.id };
}

// ---------- overlap ----------

function overlapsInLayer(p, clip, start, ignoreId) {
  const end = start + clipLen(clip);
  for (let i = 0; i < p.clips.length; i++) {
    const o = p.clips[i];
    if (o.id === ignoreId || o.layer !== clip.layer) continue;
    if (o.start < end - 0.001 && clipEnd(o) > start + 0.001) return true;
  }
  return false;
}

// Two strips may not sit on top of each other in one layer. If this one does, it moves into a new layer just below.
export function resolveOverlap(p, id) {
  const c = findClip(p, id);
  if (!c) return p;
  if (!overlapsInLayer(p, c, c.start, id)) return p;
  const li = layerIndex(p, c.layer);
  const l = newLayer();
  const layers = p.layers.slice();
  layers.splice(li + 1, 0, l);
  return pruneLayers({ clips: p.clips.map((x) => (x.id === id ? Object.assign({}, x, { layer: l.id }) : x)), layers: layers });
}

// How far a strip may grow to the left / right before it would touch its neighbours in the same layer.
export function room(p, id) {
  const c = findClip(p, id);
  let minStart = 0;
  let maxEnd = Infinity;
  if (!c) return { minStart: minStart, maxEnd: maxEnd };
  const end = clipEnd(c);
  p.clips.forEach((o) => {
    if (o.id === id || o.layer !== c.layer) return;
    if (clipEnd(o) <= c.start + 0.001) minStart = Math.max(minStart, clipEnd(o));
    else if (o.start >= end - 0.001) maxEnd = Math.min(maxEnd, o.start);
  });
  return { minStart: minStart, maxEnd: maxEnd };
}

// ---------- the toolbar actions ----------

// Split: cut a strip in two at time t (timeline seconds). Returns null when t is too close to either end.
export function splitAt(p, id, t) {
  const c = findClip(p, id);
  if (!c) return null;
  const margin = 0.05;
  if (t <= c.start + margin || t >= clipEnd(c) - margin) return null;
  const cut = c.in + (t - c.start) * c.speed;
  const left = Object.assign({}, c, { out: cut, fadeOut: 0 });
  const right = Object.assign({}, c, { id: newId('c'), start: t, in: cut, fadeIn: 0 });
  const clips = [];
  p.clips.forEach((x) => {
    if (x.id === id) {
      clips.push(left);
      clips.push(right);
    } else clips.push(x);
  });
  return { project: { clips: clips, layers: p.layers }, id: right.id };
}

// Duplicate: a copy right after the strip in the same layer, or in a new layer below if that spot is taken.
export function duplicate(p, id) {
  const c = findClip(p, id);
  if (!c) return null;
  const copy = Object.assign({}, c, { id: newId('c'), start: clipEnd(c) });
  if (!overlapsInLayer(p, copy, copy.start, null)) {
    return { project: { clips: p.clips.concat([copy]), layers: p.layers }, id: copy.id };
  }
  const li = layerIndex(p, c.layer);
  const l = newLayer();
  const layers = p.layers.slice();
  layers.splice(li + 1, 0, l);
  copy.layer = l.id;
  return { project: { clips: p.clips.concat([copy]), layers: layers }, id: copy.id };
}

export function removeClip(p, id) {
  return pruneLayers({ clips: p.clips.filter((c) => c.id !== id), layers: p.layers });
}

// Replace: the strip keeps its place and settings, but plays another song.
export function replaceSource(p, id, src) {
  return replaceClip(p, id, (c) => {
    const want = (c.out - c.in) / 1; // the same amount of the new song as before, if it has that much
    const out = Math.min(src.duration, Math.max(0.2, want));
    return Object.assign({}, c, { sid: src.sid, title: src.title, in: 0, out: out });
  });
}

export function setColorAll(p, color) {
  return { clips: p.clips.map((c) => Object.assign({}, c, { color: color })), layers: p.layers };
}

// ---------- layers ----------

export function moveLayer(p, layerId, dir) {
  const i = layerIndex(p, layerId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= p.layers.length) return p;
  const layers = p.layers.slice();
  const t = layers[i];
  layers[i] = layers[j];
  layers[j] = t;
  return { clips: p.clips, layers: layers };
}

export function patchLayer(p, layerId, patch) {
  return { clips: p.clips, layers: p.layers.map((l) => (l.id === layerId ? Object.assign({}, l, patch) : l)) };
}

export function removeLayer(p, layerId) {
  return { clips: p.clips.filter((c) => c.layer !== layerId), layers: p.layers.filter((l) => l.id !== layerId) };
}

// ---------- what the engine gets ----------

export function toNative(p) {
  return {
    layers: p.layers.map((l) => ({ mute: !!l.mute, solo: !!l.solo, vol: l.vol == null ? 1 : l.vol })),
    clips: p.clips.map((c) => ({
      id: c.id,
      sid: c.sid,
      layer: layerIndex(p, c.layer),
      start: c.start,
      in: c.in,
      out: c.out,
      vol: c.vol,
      speed: c.speed,
      keep: c.keep,
      pitch: c.pitch,
      bass: c.bass,
      treble: c.treble,
      pan: c.pan,
      fadeIn: c.fadeIn,
      fadeOut: c.fadeOut,
      rev: c.rev,
      eight: !!c.eight,
      e8speed: c.e8speed,
      e8int: c.e8int,
      e8room: c.e8room,
      e8rev: c.e8rev,
    })),
  };
}

// ---------- the timeline picture ----------

// Where things are on screen. v = { pos, pps, ph, scrollY }: pos = the time under the playhead, ph = the playhead's x.
export const timeToX = (t, v) => v.ph + (t - v.pos) * v.pps;
export const xToTime = (x, v) => v.pos + (x - v.ph) / v.pps;
export const rowTop = (i, v) => G.RULER_H + G.TOP_PAD + i * G.ROW_H - v.scrollY;

// What is under a finger at (x, y) inside the timeline? { type: 'ruler' | 'none' | 'clip' | 'trimL' | 'trimR', id? }
export function hitTest(p, sel, x, y, v) {
  if (y < G.RULER_H) return { type: 'ruler' };
  if (sel) {
    const c = findClip(p, sel);
    const li = c ? layerIndex(p, c.layer) : -1;
    if (c && li >= 0) {
      const top = rowTop(li, v);
      if (y >= top - 10 && y <= top + G.STRIP_H + 10) {
        const sx = timeToX(c.start, v);
        const ex = timeToX(clipEnd(c), v);
        const inL = x >= sx - G.HANDLE_HIT && x <= sx + 12;
        const inR = x >= ex - 12 && x <= ex + G.HANDLE_HIT;
        if (inL && inR) return { type: Math.abs(x - sx) <= Math.abs(x - ex) ? 'trimL' : 'trimR', id: c.id };
        if (inL) return { type: 'trimL', id: c.id };
        if (inR) return { type: 'trimR', id: c.id };
      }
    }
  }
  const row = Math.floor((y - G.RULER_H - G.TOP_PAD + v.scrollY) / G.ROW_H);
  if (row < 0 || row >= p.layers.length) return { type: 'none' };
  const layer = p.layers[row];
  const t = xToTime(x, v);
  for (let i = p.clips.length - 1; i >= 0; i--) {
    const c = p.clips[i];
    if (c.layer === layer.id && t >= c.start && t <= clipEnd(c)) return { type: 'clip', id: c.id, row: row };
  }
  return { type: 'none', row: row };
}

// The bars of a strip's waveform for the timeline seconds [tA, tB] (the part that is on screen). Returns { k0, h: [0..1, ...] }.
// Bar k sits at k * BAR_PITCH dp from the strip's left edge.
export function barsFor(c, src, pps, tA, tB) {
  if (!src || !src.peaks || src.peaks.length === 0) return { k0: 0, h: [] };
  const barDt = G.BAR_PITCH / pps; // timeline seconds per bar
  const len = clipLen(c);
  const kMax = Math.floor(len / barDt);
  let k0 = Math.max(0, Math.floor((tA - c.start) / barDt));
  let k1 = Math.min(kMax, Math.ceil((tB - c.start) / barDt));
  if (k1 < k0) return { k0: k0, h: [] };
  const rate = src.pps || 25;
  const n = src.peaks.length;
  const h = [];
  for (let k = k0; k <= k1; k++) {
    let s0 = c.in + k * barDt * c.speed;
    let s1 = s0 + barDt * c.speed;
    if (c.rev) {
      const a = c.out - (k * barDt + barDt) * c.speed;
      s0 = a;
      s1 = a + barDt * c.speed;
    }
    let i0 = Math.floor(s0 * rate);
    let i1 = Math.max(i0 + 1, Math.ceil(s1 * rate));
    i0 = Math.max(0, Math.min(n - 1, i0));
    i1 = Math.max(i0 + 1, Math.min(n, i1));
    let m = 0;
    for (let i = i0; i < i1; i++) if (src.peaks[i] > m) m = src.peaks[i];
    h.push(Math.max(0.05, Math.min(1, Math.pow(m / 255, 0.85))));
  }
  return { k0: k0, h: h };
}

// The marks of the ruler for [tA, tB]: a time label every `step` seconds and a dot half-way between.
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
export function rulerMarks(pps, tA, tB) {
  let step = STEPS[STEPS.length - 1];
  for (let i = 0; i < STEPS.length; i++) {
    if (STEPS[i] * pps >= 62) {
      step = STEPS[i];
      break;
    }
  }
  const labels = [];
  const dots = [];
  const first = Math.max(0, Math.floor(tA / step)) * step;
  for (let t = first; t <= tB + step; t += step) {
    labels.push(t);
    dots.push(t + step / 2);
  }
  return { labels: labels, dots: dots, step: step };
}

// ---------- magnetic snapping ----------
// Like the pro editors (Premiere, DaVinci Resolve, CapCut, DAWs): things you drag are pulled to the start of the timeline, the
// playhead and the edges of the other strips when they come within SNAP_DP of them ON SCREEN (so it feels the same at every zoom).

// Every time something may snap to: the start (0), the playhead (when given) and both edges of every other strip.
export function snapPoints(p, excludeId, playhead) {
  const pts = [0];
  if (playhead !== null && playhead !== undefined) pts.push(playhead);
  p.clips.forEach((c) => {
    if (c.id === excludeId) return;
    pts.push(c.start);
    pts.push(clipEnd(c));
  });
  return pts;
}

// The closest point to t if it is near enough: { t, snapped, at }.
export function snapNearest(t, points, pps, thresholdDp) {
  const lim = (thresholdDp === undefined ? G.SNAP_DP : thresholdDp) / pps;
  let best = null;
  let bd = lim;
  for (let i = 0; i < points.length; i++) {
    const d = Math.abs(points[i] - t);
    if (d <= bd) {
      bd = d;
      best = points[i];
    }
  }
  return best === null ? { t: t, snapped: false, at: null } : { t: best, snapped: true, at: best };
}

// A strip being moved: its start edge OR its end edge may snap, whichever is closer. Returns { start, snapped, at }.
export function snapMove(start, len, points, pps, thresholdDp) {
  const a = snapNearest(start, points, pps, thresholdDp);
  const b = snapNearest(start + len, points, pps, thresholdDp);
  if (!a.snapped && !b.snapped) return { start: start, snapped: false, at: null };
  const da = a.snapped ? Math.abs(a.t - start) : Infinity;
  const db = b.snapped ? Math.abs(b.t - (start + len)) : Infinity;
  if (da <= db) return { start: a.t, snapped: true, at: a.t };
  return { start: Math.max(0, b.t - len), snapped: true, at: b.t };
}

// A rough width check so the zoom can never go out of range.
export function clampPps(v) {
  return Math.max(G.MIN_PPS, Math.min(G.MAX_PPS, v));
}
