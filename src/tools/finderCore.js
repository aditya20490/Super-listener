// The Music Finder "Songs" rules, in one place, for the Home Screen search (see HomeFinder.js).
// Everything here is the same as the Songs page in FinderScreen.js: the same online search (iTunes, 25 results),
// the same Apple Music link rules and the same recorded download task. FinderScreen.js itself is not changed.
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

// Note: the links are read as plain text on purpose. React Native's built-in URL tool is incomplete
// (it can not read the ?i= part), which is why the old album-link fix silently did nothing.
export function appleUrl(u) {
  if (!u) return u;
  return String(u)
    .replace(/^(https?:\/\/)[^/]+/i, '$1music.apple.com')
    .replace(/([?&])uo=[^&#]*&?/i, '$1')
    .replace(/[?&]$/, '');
}

// Whatever Apple Music link comes in (song link, or album link with ?i=<songId>), the answer is always the song link:
// https://music.apple.com/<country>/song/<name>/<songId>
function toSongLink(raw) {
  const m = String(raw || '').match(/(?:https?:\/\/)?(?:music|itunes|embed\.music)\.apple\.com\/([a-z]{2})\/(song|album)\/(?:([^/?#\s]+)\/)?(?:id)?(\d+)\/?(?:[?#]([^#\s]*))?/i);
  if (!m) return null;
  const country = m[1].toLowerCase();
  const kind = m[2].toLowerCase();
  const name = m[3] || 'song';
  const id = m[4];
  if (kind === 'song') return 'https://music.apple.com/' + country + '/song/' + (m[3] ? m[3] + '/' : '') + id;
  const im = (m[5] || '').match(/(?:^|&)i=(\d+)/);
  if (im) return 'https://music.apple.com/' + country + '/song/' + name + '/' + im[1];
  return null; // a plain album link has no single song in it
}

export function normaliseLink(raw) {
  const v = String(raw || '').trim();
  if (!v) return null;
  return toSongLink(v);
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
  const song = normaliseLink(link); // last check: the website always gets the song link
  if (!song) return Promise.reject(new Error('That is not an Apple Music song link.'));
  return TA.run(TASK, song, '#id_url');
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
