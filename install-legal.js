// install-legal.js  (Music Plus release kit)
// Runs during the build. It adds: About & Legal screen (privacy policy, licenses, update check, crash reports),
// the crash logger (JavaScript + native), the Voice Cloner consent screen, and release signing.
//   node install-legal.js js      -> in the repo folder, before the app project is created
//   node install-legal.js native  -> inside musicapp/, after "expo prebuild"
//   node install-legal.js sign    -> inside musicapp/, after "expo prebuild"
// Every step is safe to run twice. If something it needs is missing it stops with a clear message.
const fs = require('fs');
const path = require('path');

const FILES = {
  legalData: String.raw`// Text for the About & Legal screen: privacy policy, open-source licenses and the Voice Cloner rules.
// The same text is used for the public privacy page (privacy.html).
export const PRIVACY_UPDATED = '5 December 2026';

export const PRIVACY = [
  {
    h: 'The short version',
    p: [
      'Music Plus has no accounts and no servers of its own. Your music, listening statistics, saved voices and settings stay on your phone. The developer does not collect, receive, sell or share your personal data.',
    ],
  },
  {
    h: 'What is stored on your phone',
    p: [
      'Your song list (read with the media permission), your edits to song details, your listening statistics and history, your settings, voices you create in Voice Cloner, and a crash log.',
      'Statistics and history are also saved as small text files in Android/media/com.mymusic.plus/MusicPlus so they come back after a reinstall. You can delete that folder at any time.',
    ],
  },
  {
    h: 'What goes over the internet, and to whom',
    p: [
      'Only when you use these features, and only to the service named. Like any website, each service also sees your IP address and basic device information.',
      '- Music Finder, covers and album search: your search words or song links go to Apple (iTunes Search).',
      '- For You playlists: artist names go to Last.fm and Apple to learn each artist’s style.',
      '- Lyrics: song and artist names go to lrclib.net. The Lyricsify page is opened inside the app.',
      '- YouTube link reader: the video link goes to YouTube to read its title, picture and captions.',
      '- Voice and splitter models: files are downloaded from Hugging Face or GitHub when you ask for them.',
      '- Update check: the app asks GitHub for the newest version, so GitHub sees your IP address.',
      '- Automate: opens websites that you choose in an in-app browser. Those sites have their own privacy rules and cookies.',
      'None of these requests carry your name, email or an account, because the app has none.',
    ],
  },
  {
    h: 'Permissions and why',
    p: [
      '- Music and audio: to find and play your songs.',
      '- Notifications: for the player controls and reminders.',
      '- Microphone: only when you record a voice in Voice Cloner. Recordings stay on your phone.',
      '- Notification access and Accessibility (optional, for the Island): to show the music pill over other apps and know which song is playing. The app does not read, store or send the text of your notifications or what is on your screen.',
      '- Battery optimisation exemption: so music keeps playing with the screen off.',
      '- Internet: for the features listed above.',
    ],
  },
  {
    h: 'Voice Cloner',
    p: [
      'Voice samples and cloned voices are processed on your phone and are never uploaded. You must only use your own voice or a voice you have permission to use. Do not use it to impersonate, deceive or harass anyone.',
    ],
  },
  {
    h: 'Crash reports',
    p: [
      'If the app crashes, a short technical note (error text, app version, Android version, phone model) is saved on your phone. Nothing is sent anywhere unless you open About & Legal and tap Share crash report, and you choose where it goes.',
    ],
  },
  {
    h: 'Your choices',
    p: [
      'You can revoke any permission in Android settings, delete the MusicPlus folder mentioned above, or clear the app’s data or uninstall it. That removes everything the app stores. Because the developer holds no copy of your data, there is nothing else to delete.',
    ],
  },
  {
    h: 'Children',
    p: ['Music Plus is not aimed at children under 13 and does not knowingly collect data from anyone.'],
  },
  {
    h: 'Changes and contact',
    p: [
      'If this policy changes, the new text appears in this screen with a new date. Questions: open an issue on the project’s GitHub page (link at the bottom of About & Legal).',
    ],
  },
];

export const LICENSES = [
  { n: 'React Native and Expo', l: 'MIT', u: 'https://github.com/facebook/react-native/blob/main/LICENSE' },
  { n: 'react-native-track-player', l: 'Apache-2.0', u: 'https://github.com/doublesymmetry/react-native-track-player/blob/main/LICENSE' },
  { n: 'Kokoro text-to-speech voices', l: 'Apache-2.0', u: 'https://huggingface.co/hexgrad/Kokoro-82M' },
  { n: 'sherpa-onnx (runs the voices)', l: 'Apache-2.0', u: 'https://github.com/k2-fsa/sherpa-onnx/blob/master/LICENSE' },
  { n: 'ONNX Runtime', l: 'MIT', u: 'https://github.com/microsoft/onnxruntime/blob/main/LICENSE' },
  { n: 'Chatterbox voice model (Resemble AI)', l: 'MIT', u: 'https://github.com/resemble-ai/chatterbox/blob/master/LICENSE' },
  { n: 'Ultimate Vocal Remover and MDX-Net vocal model', l: 'UVR code: MIT. Model terms: see link', u: 'https://github.com/Anjok07/ultimatevocalremovergui' },
  { n: 'Ionicons / @expo/vector-icons', l: 'MIT', u: 'https://github.com/expo/vector-icons/blob/master/LICENSE' },
  { n: 'Apple iTunes Search API', l: 'Apple terms', u: 'https://www.apple.com/legal/internet-services/itunes/' },
  { n: 'Last.fm API', l: 'Last.fm terms', u: 'https://www.last.fm/api/tos' },
  { n: 'LRCLIB lyrics', l: 'Open service', u: 'https://lrclib.net' },
];

export const VOICE_RULES = [
  'Only clone your own voice, or a voice whose owner has clearly given you permission.',
  'Do not use a cloned voice to pretend to be a real person, to trick or scam anyone, or to harass or defame.',
  'Do not present generated audio as a real recording of someone.',
  'You are responsible for what you create and share with it.',
];
`,
  crashLog: String.raw`// Crash log, kept on the phone only. Nothing is sent anywhere unless the user taps "Share crash report".
//  - JavaScript errors are caught here (global handler).
//  - Errors that kill the native side are written by CrashProvider.kt into crash-native.txt and read here.
import { Platform } from 'react-native';
import { BUILD } from './buildInfo';

let AS = null;
try {
  const mod = require('@react-native-async-storage/async-storage');
  AS = mod.default || mod;
} catch (e) {
  AS = null;
}
let FS = null;
try {
  FS = require('expo-file-system/legacy');
} catch (e) {
  try {
    FS = require('expo-file-system');
  } catch (e2) {
    FS = null;
  }
}

const KEY = 'mm_crash_log_v1';
const MAX = 15;
let installed = false;

function nativePath() {
  return FS && FS.documentDirectory ? FS.documentDirectory + 'crash-native.txt' : null;
}

async function readList() {
  if (!AS) return [];
  try {
    const raw = await AS.getItem(KEY);
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

async function readNative() {
  try {
    const p = nativePath();
    if (!p) return '';
    const info = await FS.getInfoAsync(p);
    if (!info || !info.exists) return '';
    return String(await FS.readAsStringAsync(p));
  } catch (e) {
    return '';
  }
}

export async function record(error, fatal, where) {
  try {
    if (!AS) return;
    const msg = error && error.message ? String(error.message) : String(error);
    const stack = error && error.stack ? String(error.stack) : '';
    const list = await readList();
    list.unshift({ t: Date.now(), fatal: !!fatal, where: where || 'js', msg: msg.slice(0, 500), stack: stack.slice(0, 3000) });
    await AS.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch (e) {}
}

// Call once, as early as possible.
export function install() {
  if (installed) return;
  installed = true;
  try {
    const EU = global.ErrorUtils;
    if (!EU || !EU.setGlobalHandler) return;
    const prev = EU.getGlobalHandler ? EU.getGlobalHandler() : null;
    EU.setGlobalHandler((error, isFatal) => {
      let finished = false;
      const next = () => {
        if (finished) return;
        finished = true;
        try {
          if (prev) prev(error, isFatal);
        } catch (e) {}
      };
      // give the write a moment to finish before a fatal error closes the app
      record(error, isFatal, 'js').then(next, next);
      setTimeout(next, 600);
    });
  } catch (e) {}
}

export async function summary() {
  const list = await readList();
  const nat = await readNative();
  const nativeCount = nat ? (nat.match(/^=== /gm) || []).length : 0;
  return { js: list.length, native: nativeCount, total: list.length + nativeCount };
}

export async function getReport() {
  const list = await readList();
  const nat = await readNative();
  const c = (Platform && Platform.constants) || {};
  const out = [];
  out.push('Music Plus crash report');
  out.push('Build: ' + BUILD);
  out.push('Android: ' + Platform.Version);
  out.push('Phone: ' + [c.Brand, c.Model].filter(Boolean).join(' '));
  out.push('');
  list.forEach((e, i) => {
    out.push('--- App error ' + (i + 1) + ' (' + new Date(e.t).toISOString() + (e.fatal ? ', fatal' : '') + ')');
    out.push(e.msg);
    if (e.stack) out.push(e.stack);
    out.push('');
  });
  if (nat) {
    out.push('--- Native crashes');
    out.push(nat);
  }
  if (!list.length && !nat) out.push('No crashes recorded.');
  return out.join('\n');
}

export async function clearAll() {
  try {
    if (AS) await AS.removeItem(KEY);
  } catch (e) {}
  try {
    const p = nativePath();
    if (p) await FS.deleteAsync(p, { idempotent: true });
  } catch (e) {}
}
`,
  crashBoot: String.raw`// Imported first by App.js so JavaScript errors are written to the crash log from the very start.
import { install } from './crashLog';

install();
`,
  updater: String.raw`// Update check for apps that are installed from a website, not from a store.
// It asks GitHub for the newest release of this app. If it is newer, the user can download it and install over the old one.
import { Linking, Platform } from 'react-native';
import { BUILD, REPO } from './buildInfo';

let AS = null;
try {
  const mod = require('@react-native-async-storage/async-storage');
  AS = mod.default || mod;
} catch (e) {
  AS = null;
}

let FS = null;
try {
  FS = require('expo-file-system/legacy');
} catch (e) {
  try {
    FS = require('expo-file-system');
  } catch (e2) {
    FS = null;
  }
}
let Launcher = null;
try {
  Launcher = require('expo-intent-launcher');
} catch (e) {
  Launcher = null;
}

export const APK_URL = 'https://github.com/' + REPO + '/releases/latest/download/MusicPlus.apk';
const API = 'https://api.github.com/repos/' + REPO + '/releases/latest';
const LAST = 'mm_update_last_check_v1';
const SKIP = 'mm_update_skip_v1';

function timeout(ms) {
  return new Promise((_, rej) => setTimeout(() => rej(new Error('The check took too long. Try again on a better connection.')), ms));
}

export async function checkForUpdate() {
  if (!BUILD || !REPO) throw new Error('This build has no update information.');
  const r = await Promise.race([fetch(API, { headers: { Accept: 'application/vnd.github+json' } }), timeout(15000)]);
  if (r.status === 404) throw new Error('No release was found.');
  if (!r.ok) throw new Error('GitHub answered with error ' + r.status + '.');
  const j = await r.json();
  const m = /(\d+)\s*$/.exec(String(j.tag_name || ''));
  const latest = m ? parseInt(m[1], 10) : 0;
  const assets = Array.isArray(j.assets) ? j.assets : [];
  const apk = assets.find((a) => a && /\.apk$/i.test(String(a.name || '')));
  return {
    current: BUILD,
    latest,
    available: latest > BUILD,
    url: apk && apk.browser_download_url ? apk.browser_download_url : APK_URL,
    size: apk && apk.size ? apk.size : 0,
  };
}

// ---------- download inside the app, then hand the file to Android's installer (Update / Cancel screen) ----------
const APK_NAME = 'MusicPlus-update.apk';
let running = null;
let cancelled = false;

export function inAppInstallPossible() {
  return !!(Platform.OS === 'android' && FS && FS.createDownloadResumable && FS.getContentUriAsync && Launcher && Launcher.startActivityAsync);
}

function apkPath() {
  return FS.cacheDirectory + APK_NAME;
}

export async function removeDownloaded() {
  try {
    if (FS) await FS.deleteAsync(apkPath(), { idempotent: true });
  } catch (e) {}
}

export async function downloadInApp(res, onProgress) {
  cancelled = false;
  await removeDownloaded();
  const known = res.size || 0;
  running = FS.createDownloadResumable(res.url, apkPath(), {}, (p) => {
    const total = p.totalBytesExpectedToWrite > 0 ? p.totalBytesExpectedToWrite : known;
    if (onProgress) onProgress(p.totalBytesWritten, total);
  });
  let r = null;
  try {
    r = await running.downloadAsync();
  } catch (e) {
    if (cancelled) throw new Error('cancelled');
    throw e;
  } finally {
    running = null;
  }
  if (cancelled) throw new Error('cancelled');
  if (!r || (r.status && r.status >= 400)) throw new Error('The download failed. Check your internet and try again.');
  const info = await FS.getInfoAsync(apkPath());
  if (!info || !info.exists || (known && info.size < known * 0.98)) throw new Error('The download did not finish. Try again.');
  return apkPath();
}

export async function cancelDownload() {
  cancelled = true;
  try {
    if (running) await running.pauseAsync();
  } catch (e) {}
  running = null;
  await removeDownloaded();
}

// Opens Android's install screen for the downloaded file. The first time, Android asks to allow Music Plus to install apps.
export async function installDownloaded() {
  const uri = await FS.getContentUriAsync(apkPath());
  await Launcher.startActivityAsync('android.intent.action.VIEW', {
    data: uri,
    flags: 1,
    type: 'application/vnd.android.package-archive',
  });
}

export function downloadUpdate(url) {
  return Linking.openURL(url || APK_URL);
}

export async function skipVersion(n) {
  try {
    if (AS) await AS.setItem(SKIP, String(n));
  } catch (e) {}
}

// Quiet check when the app opens: at most once a day, and never for a version the user chose to skip.
export async function autoCheck(onFound) {
  try {
    const now = Date.now();
    const last = AS ? parseInt((await AS.getItem(LAST)) || '0', 10) : 0;
    if (now - last < 20 * 3600 * 1000) return;
    const res = await checkForUpdate();
    if (AS) await AS.setItem(LAST, String(now));
    if (!res.available) return;
    const skipped = AS ? parseInt((await AS.getItem(SKIP)) || '0', 10) : 0;
    if (skipped === res.latest) return;
    onFound(res);
  } catch (e) {}
}
`,
  AboutScreen: String.raw`// Settings > About & Legal: version, update check, backup, privacy policy, Voice Cloner rules, licenses, crash reports.
// Looks and moves like Settings: slides in from the right, swipe from the left edge (or the back button) to go back.
// It also starts the crash log and the quiet daily update check when the app opens.
import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Modal,
  Animated,
  Easing,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  DeviceEventEmitter,
  Alert,
  Linking,
  Share,
  NativeModules,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from './Tools';
import { BUILD, REPO } from './buildInfo';
import * as Crash from './crashLog';
import * as Upd from './updater';
import * as Stats from './stats';
import * as Persist from './persist';
import { FileSystem as FS, saveFile } from './saver';
import { PRIVACY, PRIVACY_UPDATED, LICENSES, VOICE_RULES } from './legalData';

const EASE = Easing.bezier(0.2, 0.9, 0.25, 1);
const PS = NativeModules ? NativeModules.PersistentStore : null;
let Picker = null;
try {
  Picker = require('expo-document-picker');
} catch (e) {
  Picker = null;
}
const STATS_FILE = 'listening-stats.json';
const HIST_FILE = 'listening-history.json';

const kb = (n) => (n < 1024 ? n + ' B' : Math.round(n / 1024) + ' KB');

// What the automatic backup (the folder that should survive an uninstall) looks like right now.
async function readBackupStatus() {
  const out = { module: !!PS, available: false, statsBytes: 0, songs: 0, histBytes: 0 };
  if (!PS) return out;
  try {
    const i = await PS.info();
    out.available = !!(i && i.available);
  } catch (e) {}
  try {
    const raw = await PS.read(STATS_FILE);
    if (raw) {
      out.statsBytes = raw.length;
      out.songs = Object.keys(JSON.parse(raw).songs || {}).length;
    }
  } catch (e) {}
  try {
    const raw = await PS.read(HIST_FILE);
    if (raw) out.histBytes = raw.length;
  } catch (e) {}
  return out;
}

// ---------- building blocks (same look as Settings) ----------
function Section({ t, title, children }) {
  return (
    <View>
      {title ? (
        <Text style={{ color: t.muted, fontSize: 12.5, fontWeight: '700', letterSpacing: 0.9, textTransform: 'uppercase', marginTop: 26, marginBottom: 8, marginLeft: 22 }}>
          {title}
        </Text>
      ) : null}
      <View style={{ marginHorizontal: 16, borderRadius: 18, backgroundColor: t.card, overflow: 'hidden' }}>{children}</View>
    </View>
  );
}

function Row({ t, icon, tint, title, subtitle, value, onPress, chevron, last, disabled }) {
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 58, paddingVertical: 10, paddingLeft: 16, paddingRight: 14, opacity: disabled ? 0.4 : 1 }}>
      {icon ? (
        <View style={{ width: 32, height: 32, borderRadius: 9, backgroundColor: tint || t.accent, alignItems: 'center', justifyContent: 'center', marginRight: 14 }}>
          <Ionicons name={icon} size={19} color="#FFFFFF" />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={{ color: t.muted, fontSize: 12.5, lineHeight: 17, marginTop: 2 }} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {value !== undefined ? (
        <Text style={{ color: t.muted, fontSize: 14.5, fontWeight: '600', marginLeft: 8 }} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      {chevron ? <Ionicons name="chevron-forward" size={18} color={t.muted} style={{ marginLeft: 6 }} /> : null}
    </View>
  );
  const sep = !last ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: t.track, marginLeft: icon ? 62 : 16 }} /> : null;
  if (!onPress || disabled) {
    return (
      <View>
        {body}
        {sep}
      </View>
    );
  }
  return (
    <View>
      <Pressable onPress={onPress} android_disableSound style={({ pressed }) => ({ backgroundColor: pressed ? t.track : 'transparent' })}>
        {body}
      </Pressable>
      {sep}
    </View>
  );
}

function BackButton({ t, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, backgroundColor: t.card, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}
    >
      <Ionicons name="chevron-back" size={22} color={t.text} />
    </Pressable>
  );
}

function Para({ t, text, strong }) {
  return (
    <Text style={{ color: strong ? t.text : t.muted, fontSize: strong ? 16 : 14.5, fontWeight: strong ? '700' : '400', lineHeight: strong ? 22 : 21, marginTop: strong ? 22 : 8, marginHorizontal: 22 }}>
      {text}
    </Text>
  );
}

// the page body: reads the safe area of its own window
function Frame({ children }) {
  const insets = useSafeAreaInsets();
  return children(insets);
}

export default function AboutScreen() {
  const { width } = useWindowDimensions();
  const [mounted, setMounted] = useState(false);
  const [page, setPage] = useState(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [crashes, setCrashes] = useState({ total: 0 });
  const [bk, setBk] = useState(null);
  const t = useAppTheme(mounted);

  const enter = useRef(new Animated.Value(0)).current;
  const push = useRef(new Animated.Value(0)).current;
  const scrollY = useRef(new Animated.Value(0)).current;
  const closing = useRef(false);
  const pageRef = useRef(null);
  const widthRef = useRef(width);
  widthRef.current = width;

  useEffect(() => {
    Crash.install();
    const sub = DeviceEventEmitter.addListener('openAbout', () => {
      closing.current = false;
      enter.setValue(0);
      push.setValue(0);
      scrollY.setValue(0);
      pageRef.current = null;
      setPage(null);
      setMsg('');
      setMounted(true);
    });
    const timer = setTimeout(() => {
      Upd.autoCheck((res) => DeviceEventEmitter.emit('showUpdate', res));
    }, 6000);
    return () => {
      sub.remove();
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!mounted) return;
    Animated.timing(enter, { toValue: 1, duration: 280, easing: EASE, useNativeDriver: true }).start();
    Crash.summary().then(setCrashes).catch(() => {});
    readBackupStatus().then(setBk).catch(() => {});
  }, [mounted]);

  const closeAll = () => {
    if (closing.current) return;
    closing.current = true;
    Animated.timing(enter, { toValue: 0, duration: 230, easing: EASE, useNativeDriver: true }).start(() => {
      closing.current = false;
      setMounted(false);
    });
  };
  const openPage = (k) => {
    pageRef.current = k;
    setPage(k);
    Animated.timing(push, { toValue: 1, duration: 300, easing: EASE, useNativeDriver: true }).start();
  };
  const closePage = () => {
    pageRef.current = null;
    Animated.timing(push, { toValue: 0, duration: 260, easing: EASE, useNativeDriver: true }).start(() => setPage(null));
  };
  const goBack = () => {
    if (pageRef.current) closePage();
    else closeAll();
  };
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;
  const springBack = () => {
    if (pageRef.current) Animated.spring(push, { toValue: 1, useNativeDriver: true, bounciness: 0 }).start();
    else Animated.spring(enter, { toValue: 1, useNativeDriver: true, bounciness: 0 }).start();
  };

  // swipe in from the left edge = back
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (e, g) => g.dx > 4 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderGrant: () => {
        enter.stopAnimation();
        push.stopAnimation();
      },
      onPanResponderMove: (e, g) => {
        const f = Math.max(0, Math.min(1, g.dx / widthRef.current));
        if (pageRef.current) push.setValue(1 - f);
        else enter.setValue(1 - f);
      },
      onPanResponderRelease: (e, g) => {
        if (g.dx / widthRef.current > 0.3 || g.vx > 0.6) goBackRef.current();
        else springBack();
      },
      onPanResponderTerminate: springBack,
    })
  ).current;

  // ---------- actions ----------
  const check = async () => {
    if (busy) return;
    setBusy(true);
    setMsg('Checking…');
    try {
      const res = await Upd.checkForUpdate();
      if (res.available) {
        setMsg('Build ' + res.latest + ' available');
        DeviceEventEmitter.emit('showUpdate', res);
      } else {
        setMsg('Up to date');
      }
    } catch (e) {
      setMsg(e && e.message ? e.message : 'Could not check');
    }
    setBusy(false);
  };

  const saveBackupFile = async () => {
    try {
      if (!PS || !FS) throw new Error('Backup needs the newest build of the app.');
      try {
        await Stats.saveNow();
      } catch (e) {}
      const stats = await PS.read(STATS_FILE);
      const hist = await PS.read(HIST_FILE);
      if (!stats && !hist) {
        Alert.alert('Nothing to save yet', 'Listen to a few songs first, then try again.');
        return;
      }
      const d = new Date();
      const name = 'MusicPlus-backup-' + d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate() + '.json';
      const bundle = JSON.stringify({ app: 'Music Plus', kind: 'backup', v: 1, made: Date.now(), stats: stats || null, history: hist || null });
      const p = FS.cacheDirectory + name;
      await FS.writeAsStringAsync(p, bundle);
      await saveFile(p, name, 'application/json', false);
      Alert.alert('Backup saved', 'It is in Downloads, inside "Music Plus", named ' + name + '. Copy it to Google Drive so it is safe.');
    } catch (e) {
      Alert.alert('Could not save the backup', e && e.message ? e.message : 'Something went wrong.');
    }
  };

  const restoreBackupFile = async () => {
    try {
      if (!Picker || !PS || !FS) throw new Error('Restore needs the newest build of the app.');
      const r = await Picker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      if (!r || r.canceled || !r.assets || !r.assets.length) return;
      const raw = await FS.readAsStringAsync(r.assets[0].uri);
      const j = JSON.parse(raw);
      if (!j || j.app !== 'Music Plus' || j.kind !== 'backup') throw new Error('That is not a Music Plus backup file.');
      Alert.alert('Restore this backup?', 'Your listening statistics and play counts are added back. Nothing is lost.', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore',
          onPress: async () => {
            let ok = true;
            try {
              if (j.stats) ok = (await Stats.importBackup(JSON.parse(j.stats))) && ok;
              if (j.history) ok = (await Persist.importBackup(JSON.parse(j.history))) && ok;
            } catch (e) {
              ok = false;
            }
            Alert.alert(ok ? 'Restored' : 'Could not restore', ok ? 'Your statistics are back. Now swipe Music Plus away from recent apps and open it again.' : 'The backup could not be applied on this phone.');
            readBackupStatus().then(setBk).catch(() => {});
          },
        },
      ]);
    } catch (e) {
      Alert.alert('Could not restore', e && e.message ? e.message : 'Something went wrong.');
    }
  };

  const shareCrash = async () => {
    try {
      const report = await Crash.getReport();
      await Share.share({ message: report, title: 'Music Plus crash report' });
    } catch (e) {}
  };
  const clearCrash = async () => {
    await Crash.clearAll();
    setCrashes({ total: 0 });
  };

  if (!mounted) return null;

  const rootX = enter.interpolate({ inputRange: [0, 1], outputRange: [width, 0] });
  const dim = enter.interpolate({ inputRange: [0, 1], outputRange: [0, 0.55] });
  const mainX = push.interpolate({ inputRange: [0, 1], outputRange: [0, -width * 0.28] });
  const pageX = push.interpolate({ inputRange: [0, 1], outputRange: [width, 0] });
  const mainDim = push.interpolate({ inputRange: [0, 1], outputRange: [0, 0.35] });
  const barTitleOp = scrollY.interpolate({ inputRange: [28, 64], outputRange: [0, 1], extrapolate: 'clamp' });
  const bigTitleOp = scrollY.interpolate({ inputRange: [0, 44], outputRange: [1, 0], extrapolate: 'clamp' });
  const bigTitleY = scrollY.interpolate({ inputRange: [-100, 0, 60], outputRange: [0, 0, -14], extrapolate: 'clamp' });

  const PAGE_TITLE = { privacy: 'Privacy policy', voice: 'Voice Cloner rules', lic: 'Licenses' };

  const topBar = (insets, title, withFade) => (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 56, paddingTop: insets.top }}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: t.bg, opacity: withFade ? barTitleOp : 1 }]} />
      <View style={{ height: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 }}>
        <BackButton t={t} onPress={goBack} />
        <Animated.Text style={{ flex: 1, textAlign: 'center', color: t.text, fontSize: 17, fontWeight: '800', opacity: withFade ? barTitleOp : 1, marginRight: 40 }}>
          {title}
        </Animated.Text>
      </View>
    </View>
  );

  const pageBody = () => {
    if (page === 'privacy') {
      return (
        <View>
          <Para t={t} text={'Updated ' + PRIVACY_UPDATED} />
          {PRIVACY.map((s) => (
            <View key={s.h}>
              <Para t={t} strong text={s.h} />
              {s.p.map((x, i) => (
                <Para key={i} t={t} text={x} />
              ))}
            </View>
          ))}
        </View>
      );
    }
    if (page === 'voice') {
      return (
        <View>
          {VOICE_RULES.map((x, i) => (
            <Para key={i} t={t} text={x} />
          ))}
        </View>
      );
    }
    return (
      <Section t={t}>
        {LICENSES.map((x, i) => (
          <Row key={x.n} t={t} title={x.n} subtitle={x.l} chevron onPress={() => Linking.openURL(x.u).catch(() => {})} last={i === LICENSES.length - 1} />
        ))}
      </Section>
    );
  };

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={goBack}>
      <SafeAreaProvider style={{ flex: 1 }}>
        <Frame>
          {(insets) => (
            <View style={{ flex: 1 }}>
              <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#000000', opacity: dim }]} />
              <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: t.bg, transform: [{ translateX: rootX }] }]}>
                {/* ---------- main page ---------- */}
                <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ translateX: mainX }] }]}>
                  <Animated.ScrollView
                    showsVerticalScrollIndicator={false}
                    scrollEventThrottle={16}
                    onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true })}
                    contentContainerStyle={{ paddingTop: insets.top + 60, paddingBottom: insets.bottom + 48 }}
                  >
                    <Animated.Text style={{ color: t.text, fontSize: 34, fontWeight: '800', marginLeft: 22, marginBottom: 2, opacity: bigTitleOp, transform: [{ translateY: bigTitleY }] }}>
                      About & Legal
                    </Animated.Text>

                    <Section t={t} title="Music Plus">
                      <Row t={t} icon="musical-notes" tint="#FF375F" title="Version" value={BUILD ? 'Build ' + BUILD : 'Development'} />
                      <Row
                        t={t}
                        icon="cloud-download"
                        tint="#34C759"
                        title="Check for updates"
                        subtitle={msg || undefined}
                        onPress={check}
                        disabled={busy}
                        last
                      />
                    </Section>

                    <Section t={t} title="Backup">
                      <Row t={t} icon="download" tint="#0A84FF" title="Save backup file" chevron onPress={saveBackupFile} />
                      <Row t={t} icon="folder-open" tint="#FF9F0A" title="Restore from file" chevron onPress={restoreBackupFile} />
                      <Row t={t} icon="folder" tint="#8E8E93" title="Backup folder" value={bk ? (bk.available ? 'Ready' : bk.module ? 'Not available' : 'Missing') : '…'} />
                      <Row t={t} icon="stats-chart" tint="#8E8E93" title="Statistics file" value={bk ? (bk.statsBytes ? bk.songs + ' songs' : 'None yet') : '…'} />
                      <Row t={t} icon="time" tint="#8E8E93" title="History file" value={bk ? (bk.histBytes ? kb(bk.histBytes) : 'None yet') : '…'} last />
                    </Section>

                    <Section t={t} title="Legal">
                      <Row t={t} icon="lock-closed" tint="#30B0C7" title="Privacy policy" chevron onPress={() => openPage('privacy')} />
                      <Row t={t} icon="mic" tint="#BF5AF2" title="Voice Cloner rules" chevron onPress={() => openPage('voice')} />
                      <Row t={t} icon="document-text" tint="#64D2FF" title="Licenses" chevron onPress={() => openPage('lic')} last />
                    </Section>

                    <Section t={t} title="Support">
                      <Row t={t} icon="bug" tint="#F87171" title="Share crash report" value={crashes.total ? String(crashes.total) : 'None'} disabled={!crashes.total} onPress={shareCrash} />
                      <Row t={t} icon="trash" tint="#8E8E93" title="Clear crash reports" disabled={!crashes.total} onPress={clearCrash} last={!REPO} />
                      {REPO ? (
                        <Row t={t} icon="chatbubble" tint="#0A84FF" title="Report a problem" chevron onPress={() => Linking.openURL('https://github.com/' + REPO + '/issues').catch(() => {})} last />
                      ) : null}
                    </Section>
                  </Animated.ScrollView>
                  {topBar(insets, 'About & Legal', true)}
                  <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#000000', opacity: mainDim }]} />
                </Animated.View>

                {/* ---------- detail page ---------- */}
                {page ? (
                  <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: t.bg, transform: [{ translateX: pageX }], borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: t.track }]}>
                    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: insets.top + 60, paddingBottom: insets.bottom + 48 }}>
                      {pageBody()}
                    </ScrollView>
                    {topBar(insets, PAGE_TITLE[page], false)}
                  </Animated.View>
                ) : null}

                {/* left edge: swipe to go back */}
                <View {...pan.panHandlers} style={{ position: 'absolute', left: 0, top: insets.top + 56, bottom: 0, width: 22 }} />
              </Animated.View>
            </View>
          )}
        </Frame>
      </SafeAreaProvider>
    </Modal>
  );
}
`,
  UpdatePrompt: String.raw`// The update pop-up: "Update available" -> downloads inside the app with a progress bar -> Android's own Update / Cancel screen.
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Modal, Pressable, StyleSheet, DeviceEventEmitter } from 'react-native';
import { useAppTheme } from './Tools';
import { BUILD } from './buildInfo';
import * as Upd from './updater';

const mb = (n) => Math.round(n / 1048576) + ' MB';

function Button({ t, label, onPress, main }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        height: 46,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: main ? t.accent : t.track,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <Text style={{ color: main ? t.onAccent : t.text, fontSize: 15, fontWeight: '800' }}>{label}</Text>
    </Pressable>
  );
}

export default function UpdatePrompt() {
  const [res, setRes] = useState(null);
  const [state, setState] = useState('ask'); // ask | downloading | ready | error
  const [done, setDone] = useState(0);
  const [total, setTotal] = useState(0);
  const [err, setErr] = useState('');
  const t = useAppTheme(!!res);
  const lastTick = useRef(0);

  useEffect(() => {
    // an update file left over from an earlier update is no longer needed
    Upd.removeDownloaded();
    const sub = DeviceEventEmitter.addListener('showUpdate', (r) => {
      setRes(r);
      setState('ask');
      setDone(0);
      setTotal(r && r.size ? r.size : 0);
      setErr('');
    });
    return () => sub.remove();
  }, []);

  if (!res) return null;

  const close = () => setRes(null);

  const openInstaller = async () => {
    try {
      await Upd.installDownloaded();
      setState('ready');
    } catch (e) {
      setErr(e && e.message ? e.message : 'Could not open the installer.');
      setState('error');
    }
  };

  const start = async () => {
    if (!Upd.inAppInstallPossible()) {
      Upd.downloadUpdate(res.url).catch(() => {});
      close();
      return;
    }
    setState('downloading');
    setDone(0);
    try {
      await Upd.downloadInApp(res, (d, tot) => {
        const now = Date.now();
        if (now - lastTick.current < 250) return;
        lastTick.current = now;
        setDone(d);
        if (tot) setTotal(tot);
      });
      setDone(total || done);
      await openInstaller();
    } catch (e) {
      if (e && e.message === 'cancelled') return;
      setErr(e && e.message ? e.message : 'The download failed.');
      setState('error');
    }
  };

  const cancel = async () => {
    await Upd.cancelDownload();
    close();
  };

  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;

  let title = 'Update available';
  let body = 'Build ' + res.latest + ' is ready' + (res.size ? ' (' + mb(res.size) + ')' : '') + '. You have build ' + BUILD + '. Your music and settings stay.';
  if (state === 'downloading') {
    title = 'Downloading update';
    body = total > 0 ? mb(done) + ' of ' + mb(total) + '  ·  ' + pct + '%' : mb(done) + ' downloaded';
  } else if (state === 'ready') {
    title = 'Ready to install';
    body = 'Tap Update on the Android screen. If it did not open, tap Install now.';
  } else if (state === 'error') {
    title = 'Could not update';
    body = err;
  }

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={() => (state === 'downloading' ? null : close())}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', padding: 28 }}>
        <View style={{ width: '100%', maxWidth: 380, backgroundColor: t.card, borderRadius: 22, padding: 20 }}>
          <Text style={{ color: t.text, fontSize: 19, fontWeight: '800' }}>{title}</Text>
          <Text style={{ color: t.muted, fontSize: 14.5, lineHeight: 21, marginTop: 8 }}>{body}</Text>

          {state === 'downloading' ? (
            <View>
              <View style={{ height: 8, borderRadius: 4, backgroundColor: t.track, marginTop: 16, overflow: 'hidden' }}>
                <View style={{ height: 8, width: pct + '%', backgroundColor: t.accent, borderRadius: 4 }} />
              </View>
              <Text style={{ color: t.muted, fontSize: 12.5, marginTop: 10 }}>Keep Music Plus open until it finishes.</Text>
            </View>
          ) : null}

          <View style={{ flexDirection: 'row', marginTop: 20 }}>
            {state === 'ask' ? (
              <>
                <Button t={t} label="Later" onPress={close} />
                <View style={{ width: 10 }} />
                <Button t={t} main label="Update" onPress={start} />
              </>
            ) : null}
            {state === 'downloading' ? <Button t={t} label="Cancel" onPress={cancel} /> : null}
            {state === 'ready' ? (
              <>
                <Button t={t} label="Close" onPress={close} />
                <View style={{ width: 10 }} />
                <Button t={t} main label="Install now" onPress={openInstaller} />
              </>
            ) : null}
            {state === 'error' ? (
              <>
                <Button t={t} label="Close" onPress={close} />
                <View style={{ width: 10 }} />
                <Button t={t} main label="Try again" onPress={start} />
              </>
            ) : null}
          </View>
        </View>
      </View>
    </Modal>
  );
}
`,
  TtsAddon: String.raw`// Text to Speech voices are not stored inside the app (that keeps the app small).
// The first time Text to Speech is opened, this pop-up downloads them from the project's GitHub (once), unpacks them, then opens the screen.
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Modal, Pressable, ActivityIndicator, NativeModules, DeviceEventEmitter } from 'react-native';
import { useAppTheme } from './Tools';
import { REPO } from './buildInfo';

const K = NativeModules ? NativeModules.KokoroTts : null;
let FS = null;
try {
  FS = require('expo-file-system/legacy');
} catch (e) {
  try {
    FS = require('expo-file-system');
  } catch (e2) {
    FS = null;
  }
}

const TAG = 'addon-kokoro-v1';
const FILE = 'kokoro-voices.zip';
const mb = (n) => Math.round(n / 1048576) + ' MB';

function Button({ t, label, onPress, main }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({ flex: 1, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: main ? t.accent : t.track, opacity: pressed ? 0.75 : 1 })}
    >
      <Text style={{ color: main ? t.onAccent : t.text, fontSize: 15, fontWeight: '800' }}>{label}</Text>
    </Pressable>
  );
}

async function findFile() {
  const r = await fetch('https://api.github.com/repos/' + REPO + '/releases/tags/' + TAG, { headers: { Accept: 'application/vnd.github+json' } });
  if (r.status === 404) throw new Error('The voice file is not published yet. Run a new build first.');
  if (!r.ok) throw new Error('GitHub answered with error ' + r.status + '.');
  const j = await r.json();
  const a = (j.assets || []).find((x) => x && x.name === FILE);
  if (!a) throw new Error('The voice file is not published yet. Run a new build first.');
  return { url: a.browser_download_url, size: a.size || 0 };
}

export default function TtsAddon() {
  const [show, setShow] = useState(false);
  const [state, setState] = useState('ask'); // ask | downloading | installing | error
  const [info, setInfo] = useState(null);
  const [done, setDone] = useState(0);
  const [err, setErr] = useState('');
  const t = useAppTheme(show);
  const running = useRef(null);
  const cancelled = useRef(false);
  const tick = useRef(0);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('openTtsRequest', async () => {
      // no voice engine in this build: let the Text to Speech screen show its own message
      if (!K || !K.addonStatus) {
        DeviceEventEmitter.emit('openTts');
        return;
      }
      let ok = false;
      try {
        ok = await K.addonStatus();
      } catch (e) {
        ok = false;
      }
      if (ok) {
        DeviceEventEmitter.emit('openTts');
        return;
      }
      cancelled.current = false;
      setInfo(null);
      setDone(0);
      setErr('');
      setState('ask');
      setShow(true);
      findFile()
        .then(setInfo)
        .catch((e) => setInfo({ url: '', size: 0, error: e && e.message ? e.message : 'Could not reach GitHub.' }));
    });
    return () => sub.remove();
  }, []);

  if (!show) return null;
  const close = () => setShow(false);

  const start = async () => {
    try {
      let f = info;
      if (!f || !f.url) f = await findFile();
      setInfo(f);
      if (!FS || !FS.createDownloadResumable) throw new Error('Downloads are not available in this build.');
      cancelled.current = false;
      setState('downloading');
      setDone(0);
      const dest = FS.cacheDirectory + FILE;
      try {
        await FS.deleteAsync(dest, { idempotent: true });
      } catch (e) {}
      running.current = FS.createDownloadResumable(f.url, dest, {}, (p) => {
        const now = Date.now();
        if (now - tick.current < 250) return;
        tick.current = now;
        setDone(p.totalBytesWritten);
      });
      let r = null;
      try {
        r = await running.current.downloadAsync();
      } catch (e) {
        if (cancelled.current) return;
        throw e;
      } finally {
        running.current = null;
      }
      if (cancelled.current) return;
      if (!r || (r.status && r.status >= 400)) throw new Error('The download failed. Check your internet and try again.');
      const st = await FS.getInfoAsync(dest);
      if (!st || !st.exists || (f.size && st.size < f.size * 0.98)) throw new Error('The download did not finish. Try again.');
      setState('installing');
      await K.installAddon(String(dest).replace(/^file:\/\//, ''));
      setShow(false);
      DeviceEventEmitter.emit('openTts');
    } catch (e) {
      if (cancelled.current) return;
      setErr(e && e.message ? e.message : 'Something went wrong.');
      setState('error');
    }
  };

  const cancel = async () => {
    cancelled.current = true;
    try {
      if (running.current) await running.current.pauseAsync();
    } catch (e) {}
    running.current = null;
    try {
      if (FS) await FS.deleteAsync(FS.cacheDirectory + FILE, { idempotent: true });
    } catch (e) {}
    close();
  };

  const total = info && info.size ? info.size : 0;
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;

  let title = 'Download the voices';
  let body = info && info.error ? info.error : 'The Text to Speech voices are not stored in the app, to keep it small. Download them once' + (total ? ' (' + mb(total) + ')' : '') + ' and they work offline from then on. Keep about 700 MB free for a moment.';
  if (state === 'downloading') {
    title = 'Downloading voices';
    body = total > 0 ? mb(done) + ' of ' + mb(total) + '  ·  ' + pct + '%' : mb(done) + ' downloaded';
  } else if (state === 'installing') {
    title = 'Setting up the voices';
    body = 'This takes a few seconds. Please wait.';
  } else if (state === 'error') {
    title = 'Could not get the voices';
    body = err;
  }

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={() => (state === 'ask' || state === 'error' ? close() : null)}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', padding: 28 }}>
        <View style={{ width: '100%', maxWidth: 380, backgroundColor: t.card, borderRadius: 22, padding: 20 }}>
          <Text style={{ color: t.text, fontSize: 19, fontWeight: '800' }}>{title}</Text>
          <Text style={{ color: t.muted, fontSize: 14.5, lineHeight: 21, marginTop: 8 }}>{body}</Text>
          {state === 'downloading' ? (
            <View>
              <View style={{ height: 8, borderRadius: 4, backgroundColor: t.track, marginTop: 16, overflow: 'hidden' }}>
                <View style={{ height: 8, width: pct + '%', backgroundColor: t.accent, borderRadius: 4 }} />
              </View>
              <Text style={{ color: t.muted, fontSize: 12.5, marginTop: 10 }}>Keep Music Plus open until it finishes.</Text>
            </View>
          ) : null}
          {state === 'installing' ? <ActivityIndicator style={{ marginTop: 16 }} color={t.accent} /> : null}
          <View style={{ flexDirection: 'row', marginTop: 20 }}>
            {state === 'ask' ? (
              <>
                <Button t={t} label="Not now" onPress={close} />
                <View style={{ width: 10 }} />
                <Button t={t} main label="Download" onPress={start} />
              </>
            ) : null}
            {state === 'downloading' ? <Button t={t} label="Cancel" onPress={cancel} /> : null}
            {state === 'error' ? (
              <>
                <Button t={t} label="Close" onPress={close} />
                <View style={{ width: 10 }} />
                <Button t={t} main label="Try again" onPress={start} />
              </>
            ) : null}
          </View>
        </View>
      </View>
    </Modal>
  );
}
`,
  TtsModule: String.raw`package com.mymusic.player

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsKokoroModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

// Offline voices for the Text to Speech screen. Kokoro (an AI voice model) runs on the phone through sherpa-onnx.
// The model files are NOT inside the app (that keeps the app small). The first time, the app downloads them (kokoro-voices.zip)
// and installAddon() unpacks them into the app's own storage (files/kokoro-pack). After that no internet is used.
// The JS side calls: addonStatus(), installAddon(zipPath), prepare(), speak(text, voiceNumber, speed), stop(), saveWav(text, voiceNumber, speed).
class TtsModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
  override fun getName(): String = "KokoroTts"

  private val pack: File get() = File(ctx.filesDir, "kokoro-pack")
  private val lock = Any()
  private val genLock = Any()

  @Volatile private var engine: OfflineTts? = null
  @Volatile private var current: Run? = null
  @Volatile private var worker: Thread? = null
  @Volatile private var track: AudioTrack? = null

  private class Run {
    @Volatile var stop = false
  }

  private class Chunk(val samples: FloatArray, val rate: Int)

  private fun ensureEngine(): OfflineTts {
    return synchronized(lock) {
      val have = engine
      if (have != null) have else buildEngine()
    }
  }

  private fun buildEngine(): OfflineTts {
    val base = pack
    if (!File(base, ".ready").exists()) throw IllegalStateException("The voices are not downloaded yet.")
    val hasDict = File(base, "dict").isDirectory
    val kokoro = OfflineTtsKokoroModelConfig(
      model = File(base, "model.onnx").absolutePath,
      voices = File(base, "voices.bin").absolutePath,
      tokens = File(base, "tokens.txt").absolutePath,
      dataDir = File(base, "espeak-ng-data").absolutePath,
      lexicon = File(base, "lexicon-us-en.txt").absolutePath + "," + File(base, "lexicon-zh.txt").absolutePath,
      dictDir = if (hasDict) File(base, "dict").absolutePath else ""
    )
    val threads = Runtime.getRuntime().availableProcessors().coerceIn(2, 4)
    val cfg = OfflineTtsConfig(
      model = OfflineTtsModelConfig(kokoro = kokoro, numThreads = threads, debug = false, provider = "cpu")
    )
    val made = OfflineTts(null, cfg)
    engine = made
    return made
  }

  // Long text is read sentence by sentence, so the first words start quickly
  private fun splitText(raw: String): List<String> {
    val out = ArrayList<String>()
    for (para in raw.split(Regex("\\n+"))) {
      val p = para.trim()
      if (p.isEmpty()) continue
      for (piece in p.split(Regex("(?<=[.!?。！？])\\s+"))) {
        var x = piece.trim()
        while (x.length > 280) {
          var cut = x.lastIndexOf(", ", 280)
          if (cut < 40) cut = x.lastIndexOf(' ', 280)
          if (cut < 40) cut = 280
          out.add(x.substring(0, cut + 1).trim())
          x = x.substring(cut + 1).trim()
        }
        if (x.isNotEmpty()) out.add(x)
      }
    }
    return out
  }

  private fun makeTrack(rate: Int): AudioTrack {
    val min = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT)
    val size = maxOf(min * 2, rate * 4)
    return AudioTrack.Builder()
      .setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_MEDIA)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
          .build()
      )
      .setAudioFormat(
        AudioFormat.Builder()
          .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
          .setSampleRate(rate)
          .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
          .build()
      )
      .setBufferSizeInBytes(size)
      .setTransferMode(AudioTrack.MODE_STREAM)
      .build()
  }

  private fun stopInternal() {
    current?.stop = true
    try {
      track?.pause()
      track?.flush()
    } catch (e: Throwable) {
    }
    val w = worker
    if (w != null && w !== Thread.currentThread()) {
      try {
        w.join(8000)
      } catch (e: InterruptedException) {
      }
    }
  }

  // true when the voices were downloaded and unpacked before
  @ReactMethod
  fun addonStatus(promise: Promise) {
    promise.resolve(File(pack, ".ready").exists())
  }

  // Unpacks the downloaded kokoro-voices.zip into files/kokoro-pack, then deletes the zip
  @ReactMethod
  fun installAddon(zipPath: String, promise: Promise) {
    Thread {
      val tmp = File(ctx.filesDir, "kokoro-pack-tmp")
      try {
        tmp.deleteRecursively()
        tmp.mkdirs()
        val root = tmp.canonicalPath + File.separator
        java.util.zip.ZipInputStream(java.io.BufferedInputStream(java.io.FileInputStream(zipPath))).use { zin ->
          while (true) {
            val e = zin.nextEntry ?: break
            val out = File(tmp, e.name)
            if (!out.canonicalPath.startsWith(root)) throw java.io.IOException("The download has a bad file name.")
            if (e.isDirectory) {
              out.mkdirs()
            } else {
              out.parentFile?.mkdirs()
              out.outputStream().use { o -> zin.copyTo(o) }
            }
            zin.closeEntry()
          }
        }
        for (need in listOf("model.onnx", "voices.bin", "tokens.txt", "lexicon-us-en.txt", "lexicon-zh.txt")) {
          if (!File(tmp, need).exists()) throw java.io.IOException("The download is incomplete (" + need + " is missing).")
        }
        if (!File(tmp, "espeak-ng-data").isDirectory) throw java.io.IOException("The download is incomplete (espeak-ng-data is missing).")
        synchronized(lock) {
          engine = null
          pack.deleteRecursively()
          if (!tmp.renameTo(pack)) throw java.io.IOException("Could not finish the install.")
          File(pack, ".ready").writeText("ok")
        }
        try {
          File(ctx.filesDir, "kokoro").deleteRecursively()
          File(zipPath).delete()
        } catch (x: Throwable) {
        }
        promise.resolve(true)
      } catch (t: Throwable) {
        tmp.deleteRecursively()
        promise.reject("TTS", t.message ?: "Could not unpack the voices.")
      }
    }.start()
  }

  @ReactMethod
  fun prepare(promise: Promise) {
    Thread {
      try {
        ensureEngine()
        promise.resolve(true)
      } catch (t: Throwable) {
        promise.reject("TTS", t.message ?: "could not start the voice engine")
      }
    }.start()
  }

  @ReactMethod
  fun stop(promise: Promise) {
    stopInternal()
    promise.resolve(true)
  }

  // Resolves true when the text was read to the end, false when it was stopped
  @ReactMethod
  fun speak(text: String, sid: Int, speed: Double, promise: Promise) {
    stopInternal()
    val run = Run()
    current = run
    val t = Thread {
      var at: AudioTrack? = null
      var failure: Throwable? = null
      var gen: Thread? = null
      try {
        val eng = ensureEngine()
        val parts = splitText(text)
        val queue = LinkedBlockingQueue<Chunk>(3)
        val end = Chunk(FloatArray(0), 0)
        val g = Thread {
          try {
            for (p in parts) {
              if (run.stop) break
              val a = synchronized(genLock) { eng.generate(p, sid, speed.toFloat()) }
              val c = Chunk(a.samples, a.sampleRate)
              while (!run.stop && !queue.offer(c, 200, TimeUnit.MILLISECONDS)) {
              }
            }
          } catch (e: Throwable) {
            failure = e
          }
          while (!run.stop && !queue.offer(end, 200, TimeUnit.MILLISECONDS)) {
          }
        }
        gen = g
        g.start()
        var total = 0L
        while (!run.stop) {
          val c = queue.poll(200, TimeUnit.MILLISECONDS) ?: continue
          if (c.rate == 0) break
          val tr = at ?: makeTrack(c.rate).also {
            at = it
            track = it
            it.play()
          }
          var off = 0
          while (off < c.samples.size && !run.stop) {
            val n = tr.write(c.samples, off, c.samples.size - off, AudioTrack.WRITE_BLOCKING)
            if (n <= 0) break
            off += n
          }
          total += c.samples.size
        }
        val tr2 = at
        if (!run.stop && tr2 != null) {
          tr2.stop()
          var waited = 0
          while (!run.stop && tr2.playbackHeadPosition < total && waited < 100) {
            Thread.sleep(50)
            waited++
          }
        }
      } catch (e: Throwable) {
        failure = e
      } finally {
        try {
          gen?.join(10000)
        } catch (e: InterruptedException) {
        }
        try {
          at?.pause()
          at?.flush()
          at?.release()
        } catch (e: Throwable) {
        }
        if (track === at) track = null
      }
      val f = failure
      if (f != null) promise.reject("TTS", f.message ?: "the voice engine failed")
      else promise.resolve(!run.stop)
    }
    worker = t
    t.start()
  }

  // Makes the whole text into a WAV file in the app's cache and returns its path (the JS side saves it to Downloads)
  @ReactMethod
  fun saveWav(text: String, sid: Int, speed: Double, promise: Promise) {
    stopInternal()
    Thread {
      try {
        val eng = ensureEngine()
        val parts = splitText(text)
        if (parts.isEmpty()) {
          promise.reject("TTS", "There is nothing to read.")
          return@Thread
        }
        val pcm = ByteArrayOutputStream()
        var rate = 24000
        for (p in parts) {
          val a = synchronized(genLock) { eng.generate(p, sid, speed.toFloat()) }
          rate = a.sampleRate
          val bb = ByteBuffer.allocate(a.samples.size * 2).order(ByteOrder.LITTLE_ENDIAN)
          for (f in a.samples) bb.putShort((f.coerceIn(-1f, 1f) * 32767f).toInt().toShort())
          pcm.write(bb.array())
        }
        val data = pcm.toByteArray()
        val h = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
        h.put("RIFF".toByteArray()).putInt(36 + data.size).put("WAVE".toByteArray())
        h.put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(1).putInt(rate).putInt(rate * 2).putShort(2).putShort(16)
        h.put("data".toByteArray()).putInt(data.size)
        val f = File(ctx.cacheDir, "tts_" + System.currentTimeMillis() + ".wav")
        f.outputStream().use { o ->
          o.write(h.array())
          o.write(data)
        }
        promise.resolve(f.absolutePath)
      } catch (t: Throwable) {
        promise.reject("TTS", t.message ?: "could not make the audio file")
      }
    }.start()
  }
}

class TtsPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(TtsModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`,
  CrashProvider: String.raw`package com.mymusic.player

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import java.io.File
import java.io.PrintWriter
import java.io.StringWriter

/**
 * Starts before the app itself and remembers the last native crashes in crash-native.txt (on the phone only).
 * The About & Legal screen reads that file so the user can share it if they want to.
 */
class CrashProvider : ContentProvider() {
    override fun onCreate(): Boolean {
        val app = context?.applicationContext ?: return true
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            try {
                val sw = StringWriter()
                error.printStackTrace(PrintWriter(sw))
                val f = File(app.filesDir, "crash-native.txt")
                val old = if (f.exists() && f.length() < 40000) f.readText() else ""
                val entry = "=== " + java.util.Date().toString() + " thread=" + thread.name + "\n" + sw.toString().take(6000) + "\n"
                f.writeText((entry + old).take(40000))
            } catch (t: Throwable) {
            }
            previous?.uncaughtException(thread, error)
        }
        return true
    }

    override fun query(uri: Uri, projection: Array<String>?, selection: String?, selectionArgs: Array<String>?, sortOrder: String?): Cursor? = null

    override fun getType(uri: Uri): String? = null

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<String>?): Int = 0

    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<String>?): Int = 0
}
`,
  statsAppend: String.raw`
// ---- manual backup file: added by install-legal.js (used by About & Legal > Restore from file) ----
export async function importBackup(j) {
  try {
    if (!valid(j)) return false;
    data = mergeStats(data, j, false);
    cache = mergeStats(cache || blank(), j, false);
    changed();
    await persist(true);
    return true;
  } catch (e) {
    return false;
  }
}
`,
  persistAppend: String.raw`
// ---- manual backup file: added by install-legal.js (used by About & Legal > Restore from file) ----
// Puts the saved play counts back into the backup file. The next time the app opens, sync() brings them into the player.
export async function importBackup(j) {
  try {
    if (!Native || !Native.write || !valid(j)) return false;
    if (!cache) cache = (await readBackup()) || { v: 1, plays: {}, favs: {}, tags: {} };
    const now = Date.now();
    cache.plays = cache.plays || {};
    for (const fk in j.plays) {
      const m = mergeEntry(cache.plays[fk], j.plays[fk], false);
      const src = j.plays[fk] || {};
      const old = cache.plays[fk] || {};
      m.ls = now;
      m.t = src.t || old.t || '';
      m.a = src.a || old.a || '';
      cache.plays[fk] = m;
    }
    cache.favs = cache.favs || {};
    for (const fk in j.favs || {}) if (!cache.favs[fk]) cache.favs[fk] = j.favs[fk];
    cache.tags = cache.tags || {};
    for (const k in j.tags || {}) if (Array.isArray(j.tags[k]) && !cache.tags[k]) cache.tags[k] = j.tags[k];
    cache.v = 1;
    cache.app = 'Music Plus';
    cache.saved = now;
    return !!(await Native.write(FILE, JSON.stringify(cache)));
  } catch (e) {
    return false;
  }
}
`,
};

function die(m) {
  throw new Error(m);
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function appendOnce(file, marker, text) {
  if (!fs.existsSync(file)) die('missing file ' + file);
  const s = fs.readFileSync(file, 'utf8');
  if (s.indexOf(marker) >= 0) return;
  fs.writeFileSync(file, s.replace(/\s*$/, '\n') + text);
}

// replace/insert text in a file; skip if "done" is already in it; stop if the anchor is missing
function patch(file, steps) {
  if (!fs.existsSync(file)) die('missing file ' + file);
  let s = fs.readFileSync(file, 'utf8');
  for (const st of steps) {
    if (s.indexOf(st.done) >= 0) continue;
    if (s.indexOf(st.anchor) < 0) die('could not find in ' + file + ': ' + st.anchor);
    if (st.where === 'before') s = s.replace(st.anchor, () => st.add + st.anchor);
    else if (st.where === 'replace') s = s.replace(st.anchor, () => st.add);
    else s = s.replace(st.anchor, () => st.anchor + st.add);
  }
  fs.writeFileSync(file, s);
}

function modeJs() {
  // 1) the new files
  for (const name of ['legalData', 'crashLog', 'crashBoot', 'updater', 'AboutScreen', 'UpdatePrompt', 'TtsAddon']) {
    write('src/tools/' + name + '.js', FILES[name]);
  }
  const run = parseInt(process.env.GITHUB_RUN_NUMBER || '0', 10) || 0;
  const repo = process.env.GITHUB_REPOSITORY || '';
  write(
    'src/tools/buildInfo.js',
    '// Written by the build.\nexport const BUILD = ' + run + ';\nexport const REPO = ' + JSON.stringify(repo) + ';\n'
  );

  // 2) the root: crash log first, About screen mounted
  patch('App.js', [
    { done: 'crashBoot', anchor: "import React, { useEffect, useRef, useState } from 'react';", add: "import './src/tools/crashBoot';\n", where: 'before' },
    { done: 'import AboutScreen', anchor: "import MkaScreen from './src/tools/MkaScreen';", add: "\nimport AboutScreen from './src/tools/AboutScreen';" },
    { done: '<AboutScreen />', anchor: '<MkaScreen />', add: '\n        <AboutScreen />' },
    { done: 'import UpdatePrompt', anchor: "import AboutScreen from './src/tools/AboutScreen';", add: "\nimport UpdatePrompt from './src/tools/UpdatePrompt';" },
    { done: '<UpdatePrompt />', anchor: '<AboutScreen />', add: '\n        <UpdatePrompt />' },
    { done: 'import TtsAddon', anchor: "import UpdatePrompt from './src/tools/UpdatePrompt';", add: "\nimport TtsAddon from './src/tools/TtsAddon';" },
    { done: '<TtsAddon />', anchor: '<UpdatePrompt />', add: '\n        <TtsAddon />' },
  ]);

  // 3) the entry: at the very end of Settings. If Settings cannot be patched, fall back to the hamburger menu.
  try {
    patch('old-music/src/SettingsScreen.js', [
      { done: 'DeviceEventEmitter,', anchor: "  useWindowDimensions,\n} from 'react-native';", add: "  useWindowDimensions,\n  DeviceEventEmitter,\n} from 'react-native';", where: 'replace' },
      {
        done: "title=\"About & Legal\"",
        anchor: '            </Animated.ScrollView>\n\n            {/* top bar */}',
        where: 'before',
        add:
          '              <Section title="About">\n' +
          '                <Row\n' +
          '                  icon="information-circle"\n' +
          '                  tint="#0A84FF"\n' +
          '                  title="About & Legal"\n' +
          '                  chevron\n' +
          "                  onPress={() => DeviceEventEmitter.emit('openAbout')}\n" +
          '                  last\n' +
          '                />\n' +
          '              </Section>\n' +
          '            ',
      },
    ]);
    console.log('install-legal: About & Legal added at the end of Settings');
  } catch (e) {
    console.log('install-legal: WARNING Settings could not be patched (' + e.message + '), using the hamburger menu instead');
    patch('src/tools/FinderScreen.js', [
      {
        done: "wanted === 'about'",
        anchor: "if (wanted === 'stats') {",
        add: "if (wanted === 'about') {\n        setMenu(false);\n        DeviceEventEmitter.emit('openAbout');\n        return;\n      }\n      ",
        where: 'before',
      },
      {
        done: "menuItem('about'",
        anchor: "{menuItem('stats', 'stats-chart', 'Statistics', 'Your listening, saved on your phone')}",
        add: "\n            {menuItem('about', 'information-circle', 'About & Legal', '')}",
      },
    ]);
  }

  // 3a) less text on screen: no grey explanation lines under the Settings sections
  try {
    const sf = 'old-music/src/SettingsScreen.js';
    let ss = fs.readFileSync(sf, 'utf8');
    const before = ss;
    ss = ss.replace(/(<Section title="[^"]*") footer="[^"]*"/g, '$1');
    if (ss !== before) fs.writeFileSync(sf, ss);
  } catch (e) {
    console.log('install-legal: WARNING Settings footers not removed (' + e.message + ')');
  }

  // 3c) faster hamburger menu: no slow system fade; the panel slides in quickly. The theme is only re-applied when it really changed.
  try {
    patch('src/tools/FinderScreen.js', [
      { done: '  Animated,\n  Easing,\n', anchor: '  DeviceEventEmitter,\n', add: '  Animated,\n  Easing,\n' },
      {
        done: 'const menuAnim',
        anchor: '  const [menu, setMenu] = useState(false);\n',
        add:
          '  const menuAnim = useRef(new Animated.Value(0)).current;\n' +
          '  useEffect(() => {\n' +
          '    if (menu) {\n' +
          '      menuAnim.setValue(0);\n' +
          '      Animated.timing(menuAnim, { toValue: 1, duration: 150, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();\n' +
          '    }\n' +
          '  }, [menu]);\n',
      },
      { done: 'visible={menu} transparent animationType="none"', anchor: 'visible={menu} transparent animationType="fade"', add: 'visible={menu} transparent animationType="none"', where: 'replace' },
      {
        done: '<Animated.ScrollView style={{ width',
        anchor: "<ScrollView style={{ width: '80%', maxWidth: 340, backgroundColor: t.bg }}",
        add: "<Animated.ScrollView style={{ width: '80%', maxWidth: 340, backgroundColor: t.bg, transform: [{ translateX: menuAnim.interpolate({ inputRange: [0, 1], outputRange: [-340, 0] }) }] }}",
        where: 'replace',
      },
      {
        done: '</Animated.ScrollView>',
        anchor: "          </ScrollView>\n          <TouchableOpacity style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' }} activeOpacity={1} onPress={() => setMenu(false)} />",
        add:
          "          </Animated.ScrollView>\n          <Animated.View style={{ flex: 1, opacity: menuAnim }}>\n            <TouchableOpacity style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' }} activeOpacity={1} onPress={() => setMenu(false)} />\n          </Animated.View>",
        where: 'replace',
      },
    ]);
    patch('src/tools/Tools.js', [
      {
        done: 'p.id === n.id',
        anchor: '      .then((s) => setT(getTheme(s.theme)))',
        add: '      .then((s) =>\n        setT((p) => {\n          const n = getTheme(s.theme);\n          return p && p.id === n.id ? p : n;\n        })\n      )',
        where: 'replace',
      },
    ]);
  } catch (e) {
    console.log('install-legal: WARNING the faster menu could not be added (' + e.message + ')');
  }

  // 3d) first start: no Dynamic Island pop-up by itself (it still opens from the + menu > Island setup)
  try {
    patch('src/tools/IslandSetup.js', [
      { done: 'no automatic pop-up', anchor: '          setTimeout(() => setOpen(true), 2500);', add: '          /* no automatic pop-up */', where: 'replace' },
    ]);
  } catch (e) {
    console.log('install-legal: WARNING the Island pop-up could not be switched off (' + e.message + ')');
  }

  // 3e) first start: the + button stays hidden while the "Getting your music ready" screen is up
  try {
    patch('old-music/App.js', [
      { done: '  DeviceEventEmitter,\n} from', anchor: '  Easing,\n} from \'react-native\';', add: "  Easing,\n  DeviceEventEmitter,\n} from 'react-native';", where: 'replace' },
      {
        done: 'mmPrepEnd',
        anchor: '  const firstRunRef = useRef(false);\n',
        add:
          '  const prepWas = useRef(false);\n' +
          '  useEffect(() => {\n' +
          '    if (firstRun) prepWas.current = true;\n' +
          '    else if (prepWas.current) {\n' +
          '      prepWas.current = false;\n' +
          "      DeviceEventEmitter.emit('mmPrepEnd');\n" +
          '    }\n' +
          '  }, [firstRun]);\n',
      },
    ]);
    patch('src/tools/Tools.js', [
      { done: '  ActivityIndicator,\n  DeviceEventEmitter,\n} from', anchor: '  ActivityIndicator,\n} from \'react-native\';', add: "  ActivityIndicator,\n  DeviceEventEmitter,\n} from 'react-native';", where: 'replace' },
      { done: "from '../firstRun'", anchor: "import { loadSettings } from '../library';", add: "\nimport * as FirstRun from '../firstRun';" },
      {
        done: 'const [prepHold',
        anchor: "  const [link, setLink] = useState('');\n",
        add:
          '  const [prepHold, setPrepHold] = useState(true);\n' +
          '  useEffect(() => {\n' +
          '    let alive = true;\n' +
          '    FirstRun.needsSetup()\n' +
          '      .then((need) => {\n' +
          '        if (alive && !need) setPrepHold(false);\n' +
          '      })\n' +
          '      .catch(() => alive && setPrepHold(false));\n' +
          "    const sub = DeviceEventEmitter.addListener('mmPrepEnd', () => setPrepHold(false));\n" +
          '    const late = setTimeout(() => setPrepHold(false), 240000);\n' +
          '    return () => {\n' +
          '      alive = false;\n' +
          '      sub.remove();\n' +
          '      clearTimeout(late);\n' +
          '    };\n' +
          '  }, []);\n',
      },
      { done: '{prepHold', anchor: '        <TouchableOpacity\n          onPress={() => setMenu((m) => !m)}', add: '        {prepHold ? null : (\n        <TouchableOpacity\n          onPress={() => setMenu((m) => !m)}', where: 'replace' },
      {
        done: "</TouchableOpacity>\n        )}\n      </View>",
        anchor: "          <Ionicons name={menu ? 'close' : 'add'} size={26} color={t.onAccent} />\n        </TouchableOpacity>",
        add: "          <Ionicons name={menu ? 'close' : 'add'} size={26} color={t.onAccent} />\n        </TouchableOpacity>\n        )}",
        where: 'replace',
      },
    ]);
  } catch (e) {
    console.log('install-legal: WARNING the + button could not be hidden during the first start (' + e.message + ')');
  }

  // 3g) the + button hides while picking songs for a playlist or while the press menu is open
  try {
    const L = (...a) => a.join('\n');
    patch('src/tools/Tools.js', [
      {
        done: 'mmHideFab',
        anchor: '  const [prepHold, setPrepHold] = useState(true);\n',
        add: L(
          '  const [prepHold, setPrepHold] = useState(true);',
          '  const [fabHide, setFabHide] = useState(false);',
          '  useEffect(() => {',
          "    const sub = DeviceEventEmitter.addListener('mmHideFab', (v) => setFabHide(!!v));",
          '    return () => sub.remove();',
          '  }, []);',
          ''
        ),
        where: 'replace',
      },
      { done: '{prepHold || fabHide ? null : (', anchor: '{prepHold ? null : (', add: '{prepHold || fabHide ? null : (', where: 'replace' },
    ]);
  } catch (e) {
    console.log('install-legal: WARNING the + button will stay visible while picking songs (' + e.message + ')');
  }

  // 3f) Text to Speech voices are downloaded the first time, not packed inside the app (saves most of the app size)
  write('native-tts/TtsModule.kt', FILES.TtsModule);
  patch('link-tts.js', [
    {
      done: 'kokoro-voices.zip',
      anchor: "  fs.cpSync(modelFolder, dst + '/assets/' + MODEL_NAME, { recursive: true });",
      where: 'replace',
      add:
        "  // the voices are NOT packed into the app: they are zipped here and published as a download (see the workflow)\n" +
        "  fs.mkdirSync('../addon', { recursive: true });\n" +
        "  const addonZip = path.resolve('../addon/kokoro-voices.zip');\n" +
        "  if (!fs.existsSync(addonZip)) sh('cd \"' + modelFolder + '\" && zip -q -r -1 \"' + addonZip + '\" .');",
    },
  ]);
  patch('src/tools/FinderScreen.js', [
    { done: "emit('openTtsRequest')", anchor: "emit('openTts')", add: "emit('openTtsRequest')", where: 'replace' },
  ]);

  // 3b) manual backup: two small functions added at the END of stats.js and persist.js (nothing else in them is touched)
  appendOnce('src/tools/stats.js', 'importBackup', FILES.statsAppend);
  appendOnce('src/tools/persist.js', 'importBackup', FILES.persistAppend);

  // 4) Voice Cloner: one-time rules screen, and a permission tick before a voice can be saved
  const vc = 'native-studio/voice/MainActivity.kt';
  patch(vc, [
    { done: 'import android.content.Context', anchor: 'import android.app.Activity\n', add: 'import android.content.Context\n' },
    {
      done: 'import androidx.compose.material3.AlertDialog',
      anchor: 'import androidx.compose.material3.Button\n',
      add:
        'import androidx.compose.material3.AlertDialog\n' +
        'import androidx.compose.material3.Checkbox\n' +
        'import androidx.compose.foundation.rememberScrollState\n' +
        'import androidx.compose.foundation.verticalScroll\n' +
        'import androidx.compose.ui.Alignment\n',
    },
    {
      done: 'voice_cloner_rules',
      anchor: '    var tab by remember { mutableIntStateOf(0) }\n',
      add:
        '    val rulesPrefs = remember { ctx.getSharedPreferences("voice_cloner_rules", Context.MODE_PRIVATE) }\n' +
        '    var agreed by remember { mutableStateOf(rulesPrefs.getBoolean("agreed_v1", false)) }\n' +
        '    if (!agreed) {\n' +
        '        AlertDialog(\n' +
        '            onDismissRequest = {},\n' +
        '            title = { Text("Before you use Voice Cloner") },\n' +
        '            text = {\n' +
        '                Column(Modifier.verticalScroll(rememberScrollState())) {\n' +
        '                    Text(\n' +
        '                        "A cloned voice can be misused, so please agree to these rules:\\n\\n" +\n' +
        '                            "1. Only clone your own voice, or a voice whose owner has clearly given you permission.\\n\\n" +\n' +
        '                            "2. Never use it to pretend to be a real person, to trick or scam anyone, or to harass or defame.\\n\\n" +\n' +
        '                            "3. Do not present generated audio as a real recording of someone.\\n\\n" +\n' +
        '                            "4. You are responsible for what you create and share. Your voice recordings stay on this phone."\n' +
        '                    )\n' +
        '                }\n' +
        '            },\n' +
        '            confirmButton = {\n' +
        '                Button(onClick = {\n' +
        '                    rulesPrefs.edit().putBoolean("agreed_v1", true).apply()\n' +
        '                    agreed = true\n' +
        '                }) { Text("I agree") }\n' +
        '            },\n' +
        '            dismissButton = {\n' +
        '                OutlinedButton(onClick = { (ctx as? Activity)?.finish() }) { Text("No, go back") }\n' +
        '            }\n' +
        '        )\n' +
        '    }\n',
    },
    { done: 'var permitted', anchor: '    var secs by remember { mutableIntStateOf(0) }\n', add: '    var permitted by remember { mutableStateOf(false) }\n' },
    {
      done: 'Checkbox(checked = permitted',
      anchor: '        item {\n            StudioButton(\n                onClick = {\n                    store.create(name, clips)',
      where: 'before',
      add:
        '        item {\n' +
        '            Row(verticalAlignment = Alignment.CenterVertically) {\n' +
        '                Checkbox(checked = permitted, onCheckedChange = { permitted = it })\n' +
        '                Text("This is my own voice, or the speaker has given me permission to clone it.", Modifier.weight(1f))\n' +
        '            }\n' +
        '        }\n',
    },
    { done: 'permitted = false', anchor: '                    name = ""\n                    refresh()', add: '                    name = ""\n                    permitted = false\n                    refresh()', where: 'replace' },
    {
      done: '&& !recording && permitted',
      anchor: 'enabled = name.isNotBlank() && clips.isNotEmpty() && !recording,',
      add: 'enabled = name.isNotBlank() && clips.isNotEmpty() && !recording && permitted,',
      where: 'replace',
    },
  ]);
  patch('native-studio/voice/SpeakTab.kt', [
    {
      done: 'AI-generated voice',
      anchor: 'Text("Speak", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.ExtraBold)\n',
      add: '        Text("This is an AI-generated voice. Do not use it to impersonate, mislead or harass anyone.")\n',
    },
  ]);
  console.log('install-legal: About & Legal, crash log, update check and Voice Cloner rules added');
}

function modeNative() {
  const dir = 'android/app/src/main/java/com/mymusic/player';
  write(dir + '/CrashProvider.kt', FILES.CrashProvider);
  patch('android/app/src/main/AndroidManifest.xml', [
    {
      done: 'CrashProvider',
      anchor: '</application>',
      where: 'before',
      add: '    <provider android:name="com.mymusic.player.CrashProvider" android:authorities="${applicationId}.crashprovider" android:exported="false" android:initOrder="100" />\n  ',
    },
  ]);
  console.log('install-legal: native crash logger added');
}

function modeSign() {
  const f = 'android/app/build.gradle';
  if (!fs.existsSync(f)) die('missing ' + f);
  let s = fs.readFileSync(f, 'utf8');
  if (s.indexOf('KEYSTORE_PATH') >= 0) return console.log('install-legal: signing already set');
  if (!process.env.KEYSTORE_PATH || !process.env.KEYSTORE_PASSWORD) die('KEYSTORE_PATH / KEYSTORE_PASSWORD are not set');
  const rel =
    '        release {\n' +
    "            storeFile file(System.getenv('KEYSTORE_PATH'))\n" +
    "            storePassword System.getenv('KEYSTORE_PASSWORD')\n" +
    "            keyAlias 'musicplus'\n" +
    "            keyPassword System.getenv('KEYSTORE_PASSWORD')\n" +
    '        }\n';
  if (!/signingConfigs\s*\{/.test(s)) die('no signingConfigs block in build.gradle');
  s = s.replace(/signingConfigs\s*\{\n/, (m) => m + rel);
  const re = /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/;
  if (!re.test(s)) die('could not find the release build type in build.gradle');
  s = s.replace(re, (m, a) => a + 'signingConfig signingConfigs.release');
  fs.writeFileSync(f, s);
  console.log('install-legal: release builds are signed with your key');
}

const mode = process.argv[2];
try {
  if (mode === 'js') modeJs();
  else if (mode === 'native') modeNative();
  else if (mode === 'sign') modeSign();
  else die('usage: node install-legal.js js|native|sign');
} catch (e) {
  console.error('install-legal: ' + e.message);
  process.exit(1);
}
