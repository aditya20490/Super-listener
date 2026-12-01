// The Music Finder "Songs" rules, in one place, for the Home Screen search (see HomeFinder.js).
// Everything here is the same as the Songs page in FinderScreen.js: the same online search (iTunes, 25 results),
// the same Apple Music link rules and the same recorded download task.
// It also holds the download tracker: ONE download at a time, started with trackDownload(), watched with useDownload().
// The download itself is unchanged (TaskAutomator.run); the tracker only reads its progress (TaskAutomator.status).
import { useEffect, useState } from 'react';
import { NativeModules, Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { TASK } from './finderData';

let WebBrowser = null;
try {
  WebBrowser = require('expo-web-browser');
} catch (e) {
  WebBrowser = null;
}

export const TA = NativeModules ? NativeModules.TaskAutomator : null;

// The clipboard watcher in FinderScreen opens Music Finder when you copy an Apple Music link.
// Links copied from here are marked as already seen, so it does not pop open for them.
export const LAST_CLIP_KEY = 'mm_finder_lastclip';

export function appleUrl(u) {
  try {
    const x = new URL(u);
    x.hostname = 'music.apple.com';
    x.searchParams.delete('uo');
    return x.toString();
  } catch (e) {
    return u;
  }
}

export function normaliseLink(raw) {
  let v = String(raw || '').trim();
  if (!v) return null;
  if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
  if (!/music\.apple\.com\//i.test(v)) return null;
  if (!/\/song\//i.test(v) && !/[?&]i=\d+/.test(v)) return null; // a song link, or an album link with ?i=
  return v;
}

async function getJson(url) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), 15000) : null;
  try {
    const res = await fetch(url, ctl ? { signal: ctl.signal } : undefined);
    if (timer) clearTimeout(timer);
    if (!res.ok) throw new Error('Server said ' + res.status);
    return await res.json();
  } catch (e) {
    if (timer) clearTimeout(timer);
    throw e;
  }
}

// The Songs search of Music Finder: [{ id, title, artist, album, art, preview, apple }]
export async function searchSongsOnline(qIn) {
  const q = String(qIn || '').trim();
  if (!q) return [];
  const data = await getJson('https://itunes.apple.com/search?media=music&entity=song&limit=25&term=' + encodeURIComponent(q));
  return (data.results || []).map((r, i) => ({
    id: String(r.trackId || i),
    title: r.trackName,
    artist: r.artistName,
    album: r.collectionName,
    art: r.artworkUrl100,
    preview: r.previewUrl,
    apple: appleUrl(r.trackViewUrl || r.collectionViewUrl),
  }));
}

// The download: the recorded steps, only the song link changes. Same call the Download button in Music Finder makes.
export function runDownload(link) {
  if (!TA || !TA.run) return Promise.reject(new Error('Task Automator is not available in this build.'));
  return TA.run(TASK, link, '#id_url');
}

// ---------------------------------------------------------------- the download tracker

const POLL_MS = 400;
const START_WAIT_MS = 30000; // the hidden screen should report in within this
const GIVE_UP_MS = 10 * 60 * 1000; // safety net, the native side ends a stuck run much sooner

// phase: idle | preparing | downloading | done | failed
// pct: 0 to 100 once the file size is known, -1 while it is not
let dl = { phase: 'idle', link: null, pct: -1, step: 0, total: 0, message: '' };
const listeners = new Set();
let pollTimer = null;
let runToken = null;
let startedAt = 0;
let lost = 0;
let reading = false;

function setDl(next) {
  const merged = Object.assign({}, dl, next);
  let same = true;
  for (const k in merged) if (merged[k] !== dl[k]) same = false;
  if (same) return;
  dl = merged;
  listeners.forEach((fn) => {
    try {
      fn(dl);
    } catch (e) {}
  });
}

function stopPoll() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

function fail(message) {
  stopPoll();
  setDl({ phase: 'failed', pct: -1, message: message });
}

export function isDownloadActive(s) {
  const x = s || dl;
  return x.phase === 'preparing' || x.phase === 'downloading';
}

export function getDownload() {
  return dl;
}

async function readStatus() {
  if (reading || !isDownloadActive()) return;
  reading = true;
  try {
    const s = await TA.status(runToken);
    if (!isDownloadActive()) return;
    const age = Date.now() - startedAt;
    const ph = s && s.phase;
    if (ph === 'done') {
      stopPoll();
      setDl({ phase: 'done', pct: 100, message: '' });
      return;
    }
    if (ph === 'failed') {
      fail((s && s.message) || 'The download failed. Try again.');
      return;
    }
    lost = ph === 'idle' ? lost + 1 : 0;
    if (ph === 'downloading') {
      const size = Number(s.size) || 0;
      const done = Number(s.done) || 0;
      const pct = size > 0 ? Math.max(1, Math.min(99, Math.round((done / size) * 100))) : -1;
      setDl({ phase: 'downloading', pct: pct, step: s.step || 0, total: s.total || 0 });
    } else if (ph === 'steps' || ph === 'starting') {
      if (ph === 'starting' && age > START_WAIT_MS) {
        fail('Could not start the download. Try again.');
        return;
      }
      setDl({ phase: 'preparing', pct: -1, step: s.step || 0, total: s.total || 0 });
    } else if (lost >= 4) {
      fail('Lost track of the download. Try again.');
      return;
    }
    if (age > GIVE_UP_MS) fail('This took too long. Try again.');
  } catch (e) {
    lost += 1;
    if (lost >= 4) fail('Lost track of the download. Try again.');
  } finally {
    reading = false;
  }
}

// Starts the download for one Apple Music song link and keeps the tracker up to date. One at a time.
export async function trackDownload(link) {
  const l = normaliseLink(link);
  if (isDownloadActive()) return;
  if (!l) {
    setDl({ phase: 'failed', link: null, pct: -1, message: 'That is not an Apple Music song link.' });
    return;
  }
  if (!TA || !TA.run || !TA.status) {
    setDl({ phase: 'failed', link: l, pct: -1, message: 'Task Automator is not available in this build.' });
    return;
  }
  stopPoll();
  lost = 0;
  runToken = null;
  startedAt = Date.now();
  setDl({ phase: 'preparing', link: l, pct: -1, step: 0, total: 0, message: '' });
  try {
    const out = await runDownload(l);
    runToken = out && out.token;
  } catch (e) {
    fail('Could not start: ' + (e && e.message ? e.message : e));
    return;
  }
  if (!runToken) {
    fail('Could not start the download. Try again.');
    return;
  }
  startedAt = Date.now();
  pollTimer = setInterval(readStatus, POLL_MS);
}

// "Done" / "Failed" was tapped: the song row (or the Download card) goes back to normal. A running download is not touched.
export function dismissDownload() {
  if (isDownloadActive()) return;
  setDl({ phase: 'idle', link: null, pct: -1, step: 0, total: 0, message: '' });
}

// React hook: the current download state, updates by itself
export function useDownload() {
  const [s, setS] = useState(dl);
  useEffect(() => {
    setS(dl);
    listeners.add(setS);
    return () => {
      listeners.delete(setS);
    };
  }, []);
  return s;
}

export async function markLinkSeen(link) {
  const l = normaliseLink(link);
  if (!l) return;
  try {
    await AsyncStorage.setItem(LAST_CLIP_KEY, l);
  } catch (e) {}
}

// Opens a web page inside the app (an in-app browser)
export function openInApp(url) {
  if (!url) return;
  try {
    if (WebBrowser && WebBrowser.openBrowserAsync) {
      WebBrowser.openBrowserAsync(url, { showTitle: true });
      return;
    }
  } catch (e) {}
  Linking.openURL(url).catch(() => {});
}
