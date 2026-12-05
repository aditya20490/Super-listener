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
import { Linking } from 'react-native';
import { BUILD, REPO } from './buildInfo';

let AS = null;
try {
  const mod = require('@react-native-async-storage/async-storage');
  AS = mod.default || mod;
} catch (e) {
  AS = null;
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
  };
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
  AboutScreen: String.raw`// Menu > About & Legal: version, update check, privacy policy, open-source licenses, Voice Cloner rules, crash reports.
// It also starts the crash log and the quiet daily update check when the app opens.
import React, { useEffect, useState } from 'react';
import { View, Text, Modal, TouchableOpacity, ScrollView, DeviceEventEmitter, Alert, Linking, Share, NativeModules } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Screen, useAppTheme, Btn } from './Tools';
import { BUILD, REPO } from './buildInfo';
import * as Crash from './crashLog';
import * as Upd from './updater';
import * as Stats from './stats';
import * as Persist from './persist';
import { FileSystem as FS, saveFile } from './saver';
import { PRIVACY, PRIVACY_UPDATED, LICENSES, VOICE_RULES } from './legalData';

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
const when = (ms) => {
  if (!ms) return 'unknown';
  const d = new Date(ms);
  return d.getDate() + '/' + (d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
};

// What the automatic backup (the folder that should survive an uninstall) looks like right now.
async function readBackupStatus() {
  const out = { module: !!PS, available: false, path: '', statsBytes: 0, songs: 0, saved: 0, histBytes: 0 };
  if (!PS) return out;
  try {
    const i = await PS.info();
    out.available = !!(i && i.available);
    out.path = (i && i.path) || '';
  } catch (e) {}
  try {
    const raw = await PS.read(STATS_FILE);
    if (raw) {
      out.statsBytes = raw.length;
      const j = JSON.parse(raw);
      out.songs = Object.keys(j.songs || {}).length;
      out.saved = j.saved || 0;
    }
  } catch (e) {}
  try {
    const raw = await PS.read(HIST_FILE);
    if (raw) out.histBytes = raw.length;
  } catch (e) {}
  return out;
}

function Card({ t, children }) {
  return <View style={{ backgroundColor: t.card, borderRadius: 16, padding: 14, marginTop: 14 }}>{children}</View>;
}

function Head({ t, title, open, onPress }) {
  return (
    <TouchableOpacity activeOpacity={0.8} onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Text style={{ flex: 1, color: t.text, fontSize: 16, fontWeight: '800' }}>{title}</Text>
      <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={20} color={t.muted} />
    </TouchableOpacity>
  );
}

function Para({ t, text }) {
  return <Text style={{ color: t.text, fontSize: 13.5, lineHeight: 20, marginTop: 8 }}>{text}</Text>;
}

export default function AboutScreen() {
  const [open, setOpen] = useState(false);
  const [sec, setSec] = useState(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [crashes, setCrashes] = useState({ total: 0 });
  const [bk, setBk] = useState(null);
  const t = useAppTheme(open);

  useEffect(() => {
    Crash.install();
    const sub = DeviceEventEmitter.addListener('openAbout', () => setOpen(true));
    const timer = setTimeout(() => {
      Upd.autoCheck((res) => {
        Alert.alert('Update available', 'A newer version of Music Plus is ready (build ' + res.latest + ', you have build ' + BUILD + ').', [
          { text: 'Later', style: 'cancel' },
          { text: 'Skip this one', onPress: () => Upd.skipVersion(res.latest) },
          { text: 'Download', onPress: () => Upd.downloadUpdate(res.url).catch(() => {}) },
        ]);
      });
    }, 6000);
    return () => {
      sub.remove();
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (open) {
      Crash.summary().then(setCrashes).catch(() => {});
      readBackupStatus().then(setBk).catch(() => {});
    }
  }, [open]);

  const close = () => setOpen(false);
  const toggle = (k) => setSec(sec === k ? null : k);

  const check = async () => {
    setBusy(true);
    setMsg('Checking…');
    try {
      const res = await Upd.checkForUpdate();
      if (res.available) {
        setMsg('Build ' + res.latest + ' is available (you have build ' + res.current + ').');
        Alert.alert('Update available', 'Build ' + res.latest + ' is ready. Download it, open the file and tap Install. Your music and settings stay.', [
          { text: 'Not now', style: 'cancel' },
          { text: 'Download', onPress: () => Upd.downloadUpdate(res.url).catch(() => {}) },
        ]);
      } else {
        setMsg('You have the newest version (build ' + res.current + ').');
      }
    } catch (e) {
      setMsg(e && e.message ? e.message : 'Could not check for updates.');
    }
    setBusy(false);
  };

  const shareCrash = async () => {
    try {
      const report = await Crash.getReport();
      await Share.share({ message: report, title: 'Music Plus crash report' });
    } catch (e) {}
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
      Alert.alert('Backup saved', 'It is in your Downloads folder, inside "Music Plus", named ' + name + '. Copy it to Google Drive so it is safe even if you wipe the phone.');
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
      Alert.alert('Restore this backup?', 'Your listening statistics and play counts are added back (the bigger number wins, nothing is lost). Open the app again afterwards so the playlists pick them up.', [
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

  const clearCrash = async () => {
    await Crash.clearAll();
    setCrashes({ total: 0 });
  };

  return (
    <Modal visible={open} animationType="slide" onRequestClose={close} statusBarTranslucent>
      <Screen t={t} title="About & Legal" onClose={close}>
        <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 48 }}>
          <Card t={t}>
            <Text style={{ color: t.text, fontSize: 20, fontWeight: '800' }}>Music Plus</Text>
            <Text style={{ color: t.muted, fontSize: 13, marginTop: 2 }}>{BUILD ? 'Build ' + BUILD : 'Development build'}</Text>
            <View style={{ flexDirection: 'row', marginTop: 12 }}>
              <Btn t={t} icon="cloud-download" label={busy ? 'Checking…' : 'Check for updates'} onPress={check} disabled={busy} />
            </View>
            {msg ? <Text style={{ color: t.muted, fontSize: 13, marginTop: 10 }}>{msg}</Text> : null}
          </Card>

          <Card t={t}>
            <Text style={{ color: t.text, fontSize: 16, fontWeight: '800' }}>Backup of your listening data</Text>
            <Text style={{ color: t.muted, fontSize: 13, marginTop: 4, lineHeight: 19 }}>
              Before you uninstall or change phone, tap Save backup file and keep it in Google Drive. After installing again, tap Restore from file.
            </Text>
            {bk ? (
              <View style={{ marginTop: 10 }}>
                <Text style={{ color: t.text, fontSize: 12.5, lineHeight: 19 }}>
                  {'Automatic backup folder: ' + (bk.available ? 'ready' : bk.module ? 'NOT available on this phone' : 'missing from this build')}
                </Text>
                <Text style={{ color: t.text, fontSize: 12.5, lineHeight: 19 }}>
                  {'Statistics file: ' + (bk.statsBytes ? kb(bk.statsBytes) + ', ' + bk.songs + ' songs, saved ' + when(bk.saved) : 'none yet')}
                </Text>
                <Text style={{ color: t.text, fontSize: 12.5, lineHeight: 19 }}>{'History file: ' + (bk.histBytes ? kb(bk.histBytes) : 'none yet')}</Text>
                {bk.path ? <Text style={{ color: t.muted, fontSize: 11.5, marginTop: 4 }}>{bk.path}</Text> : null}
              </View>
            ) : null}
            <View style={{ flexDirection: 'row', marginTop: 12 }}>
              <Btn t={t} icon="download" label="Save backup file" onPress={saveBackupFile} />
              <View style={{ width: 10 }} />
              <Btn t={t} alt icon="folder-open" label="Restore from file" onPress={restoreBackupFile} />
            </View>
          </Card>

          <Card t={t}>
            <Head t={t} title="Privacy policy" open={sec === 'privacy'} onPress={() => toggle('privacy')} />
            {sec === 'privacy' ? (
              <View>
                <Text style={{ color: t.muted, fontSize: 12, marginTop: 6 }}>Updated {PRIVACY_UPDATED}</Text>
                {PRIVACY.map((s) => (
                  <View key={s.h}>
                    <Text style={{ color: t.accent, fontSize: 14, fontWeight: '800', marginTop: 14 }}>{s.h}</Text>
                    {s.p.map((x, i) => (
                      <Para key={i} t={t} text={x} />
                    ))}
                  </View>
                ))}
              </View>
            ) : null}
          </Card>

          <Card t={t}>
            <Head t={t} title="Voice Cloner rules" open={sec === 'voice'} onPress={() => toggle('voice')} />
            {sec === 'voice' ? VOICE_RULES.map((x, i) => <Para key={i} t={t} text={'• ' + x} />) : null}
          </Card>

          <Card t={t}>
            <Head t={t} title="Open-source licenses" open={sec === 'lic'} onPress={() => toggle('lic')} />
            {sec === 'lic' ? (
              <View>
                <Para t={t} text="Music Plus is built with the software below. Tap one to read its license or terms." />
                {LICENSES.map((x) => (
                  <TouchableOpacity key={x.n} activeOpacity={0.7} onPress={() => Linking.openURL(x.u).catch(() => {})} style={{ paddingVertical: 9 }}>
                    <Text style={{ color: t.text, fontSize: 14, fontWeight: '700' }}>{x.n}</Text>
                    <Text style={{ color: t.muted, fontSize: 12, marginTop: 1 }}>{x.l}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}
          </Card>

          <Card t={t}>
            <Text style={{ color: t.text, fontSize: 16, fontWeight: '800' }}>Crash reports</Text>
            <Text style={{ color: t.muted, fontSize: 13, marginTop: 4 }}>
              {crashes.total
                ? crashes.total + ' saved on this phone. They are never sent automatically.'
                : 'None saved. If the app ever crashes, a note is kept here on your phone only.'}
            </Text>
            <View style={{ flexDirection: 'row', marginTop: 12 }}>
              <Btn t={t} icon="share-outline" label="Share crash report" onPress={shareCrash} disabled={!crashes.total} />
              <View style={{ width: 10 }} />
              <Btn t={t} alt icon="trash" label="Clear" onPress={clearCrash} disabled={!crashes.total} />
            </View>
          </Card>

          {REPO ? (
            <TouchableOpacity activeOpacity={0.7} onPress={() => Linking.openURL('https://github.com/' + REPO + '/issues').catch(() => {})} style={{ marginTop: 18, alignItems: 'center' }}>
              <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700' }}>Questions or problems? Open an issue on GitHub</Text>
            </TouchableOpacity>
          ) : null}
        </ScrollView>
      </Screen>
    </Modal>
  );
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
  for (const name of ['legalData', 'crashLog', 'crashBoot', 'updater', 'AboutScreen']) {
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
          '              <Section title="About" footer="Updates, privacy policy, licenses, backup and crash reports.">\n' +
          '                <Row\n' +
          '                  icon="information-circle"\n' +
          '                  tint="#0A84FF"\n' +
          '                  title="About & Legal"\n' +
          '                  subtitle="Updates, privacy, backup, licenses"\n' +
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
        add: "\n            {menuItem('about', 'information-circle', 'About & Legal', 'Updates, privacy, backup, licenses')}",
      },
    ]);
  }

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
