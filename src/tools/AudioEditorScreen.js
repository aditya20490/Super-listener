/*
 * NOTICE TO ANY AI ASSISTANT OR DEVELOPER: this is the in-app Audio Editor (opened from the hamburger menu).
 * It was redesigned at the OWNER's request as a multi-strip timeline (the look of the owner's screenshot): several audio strips
 * on layers, a fixed playhead, and a bottom toolbar (Split, Volume, Speed, Adjust, Duplicate, Replace, Look, Delete, Overlay, Add).
 * Do not rewrite, refactor, rename or "improve" it unless the OWNER asks you to change this exact feature. Ask first if you think something is wrong.
 *
 * How it works:
 *  - audioTimeline.js holds ALL the project logic (strips, layers, split, duplicate, overlay, trim limits, hit testing). It is plain code and tested on its own.
 *  - This screen only draws that project and turns touches into changes of it. Every change makes a NEW project; undo/redo just walks back and forth through them.
 *  - The real audio lives in the native module "MultiEditor" (native-audioedit/MultiEditorModule.java + MultiMix.java). The screen sends it the whole
 *    project (debounced); it mixes all strips for playback and saving. Song files on the phone are never changed; the result is saved as a NEW file.
 *  - The old single-song native module "AudioEditor" (loop finder etc.) is still in the app, untouched, but this screen no longer uses it.
 * The native files, link-audioedit.js, patch-finder.js and audioTimeline.js belong together. Do not change one without the others.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  TextInput,
  ScrollView,
  FlatList,
  PanResponder,
  NativeModules,
  DeviceEventEmitter,
  Alert,
  ActivityIndicator,
  Image,
  useWindowDimensions,
} from 'react-native';
import * as MediaLibrary from 'expo-media-library';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Engine from '../audioEngine';
import { saveFile } from './saver';
import * as TL from './audioTimeline';

const AE = NativeModules ? NativeModules.MultiEditor : null;

let ImagePicker = null;
try {
  ImagePicker = require('expo-image-picker');
} catch (e) {
  ImagePicker = null;
}

// A small tick you can feel (the phone's own touch feedback, no extra permission). Used when something snaps into place.
const tick = (kind) => {
  try {
    if (AE && AE.haptic) AE.haptic(kind || 'tick');
  } catch (e) {}
};

// The editor has its own dark look (it does not follow the app theme).
const C = {
  bg: '#121213',
  ruler: '#1c1c1d',
  timeline: '#19191a',
  bottom: '#1e1e1f',
  line: '#2b2b2d',
  text: '#ffffff',
  soft: '#d4d4d8',
  muted: '#8e8e93',
  chip: '#2b2b2d',
  accent: '#12c7ee',
  danger: '#ff453a',
};

function cleanTitle(name) {
  return String(name || '')
    .replace(/\.[A-Za-z0-9]{2,5}$/, '')
    .replace(/_/g, ' ')
    .trim();
}

function mbText(bytes) {
  const mb = bytes / 1048576;
  return mb >= 1000 ? (mb / 1024).toFixed(1) + ' GB' : Math.max(1, Math.round(mb)) + ' MB';
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function sizeText(bytes) {
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

// ---------------------------------------------------------------- small pieces

// One audio strip: a rounded coloured bar with its waveform. Drawn only for the part that is near the screen.
const Strip = React.memo(function Strip({ c, src, pps, winA, winB, top, dim }) {
  const col = TL.colorOf(c.color);
  const w = TL.clipLen(c) * pps;
  const H = TL.G.STRIP_H;
  const bars = useMemo(() => TL.barsFor(c, src, pps, winA, winB), [c.in, c.out, c.speed, c.rev, c.start, src, pps, winA, winB]);
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', left: c.start * pps, top: top, width: w, height: H, borderRadius: 7, backgroundColor: col.bar, overflow: 'hidden', opacity: dim ? 0.38 : 1 }}
    >
      {bars.h.map((h, i) => {
        const k = bars.k0 + i;
        const bh = Math.max(2, h * (H - 10));
        return <View key={k} style={{ position: 'absolute', left: k * TL.G.BAR_PITCH, top: (H - bh) / 2, width: TL.G.BAR_W, height: bh, borderRadius: 1.5, backgroundColor: col.wave }} />;
      })}
      {c.eight ? (
        <View style={{ position: 'absolute', left: 5, top: 4, paddingHorizontal: 5, paddingVertical: 1, borderRadius: 5, backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <Text style={{ color: '#fff', fontSize: 9, fontWeight: '800' }}>8D</Text>
        </View>
      ) : null}
    </View>
  );
});

// A slider you drag. Bipolar sliders fill from the middle. A "lazy" slider only applies its value when you let go
// (used for effects that take a moment to compute, like pitch, speed, EQ and 8D).
function MiniSlider({ label, value, min, max, step, onChange, onEnd, show, bipolar, lazy }) {
  const [w, setW] = useState(200);
  const [drag, setDrag] = useState(null);
  const ref = useRef({});
  ref.current = { w: w, min: min, max: max, step: step, onChange: onChange, onEnd: onEnd, lazy: lazy, setDrag: setDrag };
  const last = useRef(value);
  const x0 = useRef(0);
  const toVal = (x) => {
    const r = ref.current;
    const f = clamp(x / r.w, 0, 1);
    let v = r.min + f * (r.max - r.min);
    v = Math.round(v / r.step) * r.step;
    return clamp(+v.toFixed(4), r.min, r.max);
  };
  const push = (v) => {
    const r = ref.current;
    if (r.lazy) r.setDrag(v);
    else if (r.onChange) r.onChange(v);
  };
  const finish = () => {
    const r = ref.current;
    const v = last.current;
    if (r.lazy) r.setDrag(null);
    if (r.onEnd) r.onEnd(v);
  };
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        x0.current = e.nativeEvent.locationX;
        const v = toVal(x0.current);
        last.current = v;
        push(v);
      },
      onPanResponderMove: (e, gs) => {
        const v = toVal(x0.current + gs.dx);
        if (v !== last.current) {
          last.current = v;
          push(v);
        }
      },
      onPanResponderRelease: finish,
      onPanResponderTerminate: finish,
    })
  ).current;
  const cur = drag !== null ? drag : value;
  const f = clamp((cur - min) / (max - min), 0, 1);
  const mid = bipolar ? clamp((0 - min) / (max - min), 0, 1) : 0;
  const a = Math.min(f, mid) * w;
  const b = Math.max(f, mid) * w;
  return (
    <View style={{ marginBottom: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ flex: 1, color: C.soft, fontSize: 13 }}>{label}</Text>
        <Text style={{ color: C.text, fontSize: 13, fontWeight: '700' }}>{show ? show(cur) : String(cur)}</Text>
      </View>
      <View onLayout={(e) => setW(Math.max(60, e.nativeEvent.layout.width))} style={{ height: 34, justifyContent: 'center' }} {...pan.panHandlers}>
        <View pointerEvents="none" style={{ height: 3, borderRadius: 2, backgroundColor: '#3a3a3d' }} />
        <View pointerEvents="none" style={{ position: 'absolute', left: a, width: Math.max(0, b - a), top: 15.5, height: 3, borderRadius: 2, backgroundColor: C.accent }} />
        {bipolar ? <View pointerEvents="none" style={{ position: 'absolute', left: mid * w - 1, top: 11, width: 2, height: 12, backgroundColor: '#5a5a5e' }} /> : null}
        <View pointerEvents="none" style={{ position: 'absolute', left: clamp(f * w - 10, 0, w - 20), top: 7, width: 20, height: 20, borderRadius: 10, backgroundColor: '#fff' }} />
      </View>
    </View>
  );
}

// The "split" picture: two brackets with a gap, like the design.
function SplitGlyph({ color }) {
  const edge = { width: 9, height: 22, borderTopWidth: 2, borderBottomWidth: 2, borderColor: color };
  return (
    <View style={{ width: 26, height: 26, flexDirection: 'row', justifyContent: 'center', alignItems: 'center' }}>
      <View style={[edge, { borderRightWidth: 2, borderTopRightRadius: 4, borderBottomRightRadius: 4, marginRight: 3 }]} />
      <View style={[edge, { borderLeftWidth: 2, borderTopLeftRadius: 4, borderBottomLeftRadius: 4, marginLeft: 3 }]} />
    </View>
  );
}

function Tool({ icon, label, onPress, disabled, w, active }) {
  const color = active ? C.accent : C.soft;
  return (
    <TouchableOpacity onPress={onPress} disabled={disabled} activeOpacity={0.6} style={{ width: w, alignItems: 'center', paddingTop: 12, paddingBottom: 10, opacity: disabled ? 0.32 : 1 }}>
      {icon === 'split' ? <SplitGlyph color={color} /> : <Ionicons name={icon} size={26} color={color} />}
      <Text style={{ marginTop: 6, fontSize: 12, color: color }} numberOfLines={1}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

function PanelBar({ title, onDone, right }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
      <Text style={{ flex: 1, color: C.text, fontSize: 15, fontWeight: '700' }}>{title}</Text>
      {right}
      <TouchableOpacity onPress={onDone} hitSlop={{ top: 10, bottom: 10, left: 14, right: 10 }} style={{ marginLeft: 14 }}>
        <Ionicons name="checkmark" size={28} color={C.text} />
      </TouchableOpacity>
    </View>
  );
}

function Chip({ label, on, onPress }) {
  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.8} style={{ paddingHorizontal: 13, paddingVertical: 8, borderRadius: 15, marginRight: 8, marginBottom: 8, backgroundColor: on ? C.accent : C.chip }}>
      <Text style={{ fontWeight: '700', fontSize: 13, color: on ? '#04222a' : C.text }}>{label}</Text>
    </TouchableOpacity>
  );
}

function ToggleRow({ label, sub, on, onPress }) {
  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.8} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: C.text, fontWeight: '600', fontSize: 14 }}>{label}</Text>
        {sub ? <Text style={{ color: C.muted, fontSize: 12, marginTop: 1 }}>{sub}</Text> : null}
      </View>
      <View style={{ width: 44, height: 26, borderRadius: 13, backgroundColor: on ? C.accent : '#3a3a3d', justifyContent: 'center', padding: 3 }}>
        <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: '#fff', alignSelf: on ? 'flex-end' : 'flex-start' }} />
      </View>
    </TouchableOpacity>
  );
}

function SoloBtn({ on, onPress }) {
  return (
    <TouchableOpacity onPress={onPress} hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }} style={{ padding: 7 }}>
      <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: on ? C.accent : C.soft, backgroundColor: on ? C.accent : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: on ? '#04222a' : C.soft, fontSize: 12, fontWeight: '800' }}>S</Text>
      </View>
    </TouchableOpacity>
  );
}

function IconBtn({ name, onPress, disabled, active, size }) {
  return (
    <TouchableOpacity onPress={onPress} disabled={disabled} hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }} style={{ padding: 7, opacity: disabled ? 0.28 : 1 }}>
      <Ionicons name={name} size={size || 21} color={active ? C.accent : C.soft} />
    </TouchableOpacity>
  );
}


// ---------------------------------------------------------------- the Export screen (a page of its own)

function Field({ label, value, onChangeText, placeholder, keyboardType, maxLength, multiline, editable }) {
  return (
    <View style={{ marginBottom: 10 }}>
      <Text style={{ color: C.muted, fontSize: 12, marginBottom: 5 }}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        editable={editable}
        placeholder={placeholder}
        placeholderTextColor="#5d5d62"
        keyboardType={keyboardType}
        maxLength={maxLength}
        multiline={multiline}
        style={{ backgroundColor: C.chip, color: C.text, borderRadius: 12, paddingHorizontal: 14, paddingVertical: multiline ? 10 : 0, height: multiline ? 76 : 44, fontSize: 15, textAlignVertical: multiline ? 'top' : 'center' }}
      />
    </View>
  );
}

function CoverOption({ on, title, sub, onPress, last }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.85}
      style={{ flex: 1, borderRadius: 14, padding: 12, borderWidth: 2, borderColor: on ? C.accent : C.line, backgroundColor: on ? 'rgba(18,199,238,0.08)' : C.chip, marginRight: last ? 0 : 8 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: on ? C.accent : C.muted, alignItems: 'center', justifyContent: 'center' }}>
          {on ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: C.accent }} /> : null}
        </View>
        <Text style={{ color: C.text, fontWeight: '700', fontSize: 14, marginLeft: 8 }}>{title}</Text>
      </View>
      <Text style={{ color: C.muted, fontSize: 12, marginTop: 6 }}>{sub}</Text>
    </TouchableOpacity>
  );
}

function SectionTitle({ children }) {
  return <Text style={{ color: C.text, fontSize: 16, fontWeight: '800', marginTop: 18, marginBottom: 10 }}>{children}</Text>;
}

function ExportScreen(p) {
  const { insets, dur, stage, prog, result, error, format, name, meta, cover, coverMode, coverBusy } = p;
  const saving = stage === 'saving';
  const setM = (k) => (v) => p.setMeta({ ...meta, [k]: v });
  const root = { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: C.bg, paddingTop: insets.top, paddingBottom: insets.bottom };

  if (stage === 'done') {
    return (
      <View style={[root, { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28 }]}>
        <View style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="checkmark" size={58} color="#fff" />
        </View>
        <Text style={{ color: C.text, fontSize: 24, fontWeight: '800', marginTop: 22 }}>Saved</Text>
        <Text style={{ color: C.soft, fontSize: 15, marginTop: 8, textAlign: 'center' }} numberOfLines={2}>
          {result ? result.name : ''}
        </Text>
        <Text style={{ color: C.muted, fontSize: 13, marginTop: 6, textAlign: 'center' }}>
          Music / Edited songs{result ? '  ·  ' + sizeText(result.bytes) : ''}
        </Text>
        {result && result.tagged ? <Text style={{ color: C.muted, fontSize: 13, marginTop: 4, textAlign: 'center' }}>{cover ? 'Song details and cover art added' : 'Song details added'}</Text> : null}
        {result && result.tagError ? <Text style={{ color: C.muted, fontSize: 12, marginTop: 8, textAlign: 'center' }}>The song is saved, but the details and cover could not be added to it.</Text> : null}
        <Text style={{ color: C.muted, fontSize: 12, marginTop: 14, textAlign: 'center' }}>Pull down on your song list to refresh it.</Text>
        <TouchableOpacity onPress={p.onDone} activeOpacity={0.85} style={{ marginTop: 28, alignSelf: 'stretch', height: 50, borderRadius: 15, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: '#fff', fontWeight: '800', fontSize: 17 }}>Done</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const ext = format === 'wav' ? '.wav' : '.m4a';
  const estimate = format === 'wav' ? dur * 44100 * 4 : dur * 24000;
  const coverUri = cover ? 'file://' + (coverMode === 'full' ? cover.fullPath : cover.smallPath) : null;

  return (
    <View style={root}>
      <View style={{ flexDirection: 'row', alignItems: 'center', height: 52, paddingHorizontal: 8 }}>
        <TouchableOpacity onPress={p.onBack} disabled={saving} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: saving ? 0.35 : 1 }}>
          <Ionicons name="chevron-back" size={28} color={C.text} />
        </TouchableOpacity>
        <Text style={{ color: C.text, fontSize: 19, fontWeight: '800', marginLeft: 4 }}>Export</Text>
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}>
        <SectionTitle>Cover art</SectionTitle>
        <View style={{ flexDirection: 'row' }}>
          <TouchableOpacity onPress={p.onPickCover} disabled={saving || coverBusy} activeOpacity={0.85} style={{ width: 128, height: 128, borderRadius: 16, backgroundColor: C.chip, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
            {coverUri ? (
              <Image source={{ uri: coverUri }} style={{ width: 128, height: 128 }} resizeMode="cover" />
            ) : (
              <View style={{ alignItems: 'center' }}>
                <Ionicons name="image-outline" size={36} color={C.muted} />
                <Text style={{ color: C.muted, fontSize: 12, marginTop: 6 }}>No cover</Text>
              </View>
            )}
            {coverBusy ? (
              <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}>
                <ActivityIndicator color={C.accent} />
              </View>
            ) : null}
          </TouchableOpacity>
          <View style={{ flex: 1, marginLeft: 14, justifyContent: 'center' }}>
            <Text style={{ color: C.soft, fontSize: 13 }}>The picture music apps show for this song, also on the lock screen.</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12 }}>
              <TouchableOpacity onPress={p.onPickCover} disabled={saving || coverBusy} activeOpacity={0.85} style={{ paddingHorizontal: 14, paddingVertical: 9, borderRadius: 15, backgroundColor: C.accent }}>
                <Text style={{ color: '#04222a', fontWeight: '800', fontSize: 13 }}>{cover ? 'Change' : 'Choose image'}</Text>
              </TouchableOpacity>
              {cover ? (
                <TouchableOpacity onPress={p.onRemoveCover} disabled={saving} style={{ paddingHorizontal: 12, paddingVertical: 9 }}>
                  <Text style={{ color: C.muted, fontWeight: '700', fontSize: 13 }}>Remove</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        </View>

        {cover ? (
          <View style={{ marginTop: 14 }}>
            <View style={{ flexDirection: 'row' }}>
              <CoverOption on={coverMode === 'small'} title="Compressed" sub={'JPEG, up to 1000 px  ·  ' + sizeText(cover.smallBytes)} onPress={() => p.setCoverMode('small')} />
              <CoverOption last on={coverMode === 'full'} title="Original" sub={'Your picture untouched  ·  ' + sizeText(cover.fullBytes)} onPress={() => p.setCoverMode('full')} />
            </View>
            <Text style={{ color: C.muted, fontSize: 12, marginTop: 8 }}>
              Your picture is {cover.width} × {cover.height}. Compressed keeps the file small; Original keeps every pixel.
            </Text>
          </View>
        ) : null}

        <SectionTitle>File</SectionTitle>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 4 }}>
          <Chip label="M4A  (small)" on={format === 'm4a'} onPress={() => !saving && p.setFormat('m4a')} />
          <Chip label="WAV  (full quality)" on={format === 'wav'} onPress={() => !saving && p.setFormat('wav')} />
        </View>
        <Field label="File name" value={name} onChangeText={p.setName} editable={!saving} placeholder="My mix" />
        <Text style={{ color: C.muted, fontSize: 12 }}>
          {name || 'My mix'}
          {ext}  ·  {TL.fmtLong(dur)}  ·  about {sizeText(estimate)}
        </Text>
        {format === 'wav' && cover ? <Text style={{ color: C.muted, fontSize: 12, marginTop: 6 }}>Some players ignore the cover inside a WAV file. M4A shows it everywhere.</Text> : null}

        <SectionTitle>Song details</SectionTitle>
        <Field label="Title" value={meta.title} onChangeText={setM('title')} editable={!saving} placeholder="Song title" />
        <Field label="Artist" value={meta.artist} onChangeText={setM('artist')} editable={!saving} placeholder="Artist" />
        <Field label="Album" value={meta.album} onChangeText={setM('album')} editable={!saving} placeholder="Album" />
        <Field label="Album artist" value={meta.albumArtist} onChangeText={setM('albumArtist')} editable={!saving} placeholder="Album artist" />
        <Field label="Genre" value={meta.genre} onChangeText={setM('genre')} editable={!saving} placeholder="Genre" />
        <View style={{ flexDirection: 'row' }}>
          <View style={{ flex: 1, marginRight: 10 }}>
            <Field label="Year" value={meta.year} onChangeText={setM('year')} editable={!saving} placeholder="2026" keyboardType="number-pad" maxLength={4} />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Track number" value={meta.track} onChangeText={setM('track')} editable={!saving} placeholder="1  or  1/12" keyboardType="numbers-and-punctuation" maxLength={7} />
          </View>
        </View>
        <Field label="Composer" value={meta.composer} onChangeText={setM('composer')} editable={!saving} placeholder="Composer" />
        <Field label="Comment" value={meta.comment} onChangeText={setM('comment')} editable={!saving} placeholder="Notes about this song" multiline />
      </ScrollView>

      <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12, backgroundColor: C.bottom, borderTopWidth: 1, borderTopColor: C.line }}>
        {error ? <Text style={{ color: C.danger, fontSize: 13, marginBottom: 10 }}>{error}</Text> : null}
        {saving ? (
          <View style={{ paddingVertical: 4 }}>
            <View style={{ height: 8, borderRadius: 4, backgroundColor: C.chip, overflow: 'hidden' }}>
              <View style={{ height: 8, width: Math.round(prog.f * 100) + '%', backgroundColor: C.accent }} />
            </View>
            <Text style={{ color: C.muted, fontSize: 13, marginTop: 8 }}>{prog.stage}</Text>
          </View>
        ) : (
          <TouchableOpacity onPress={p.onExport} activeOpacity={0.85} style={{ height: 50, borderRadius: 15, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 17 }}>{error ? 'Try again' : 'Export'}</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- the screen

export default function AudioEditorScreen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('openAudioEditor', () => setOpen(true));
    return () => sub.remove();
  }, []);
  return (
    <View pointerEvents="box-none">
      <Modal visible={open} animationType="slide" onRequestClose={() => DeviceEventEmitter.emit('audioEditorBack')}>
        <SafeAreaProvider style={{ flex: 1 }}>{open ? <Editor onClose={() => setOpen(false)} /> : null}</SafeAreaProvider>
      </Modal>
    </View>
  );
}

function Editor({ onClose }) {
  const insets = useSafeAreaInsets();
  const { width: W, height: winH } = useWindowDimensions();
  const PH = Math.round(W * 0.275); // where the fixed playhead stands
  const G = TL.G;

  // ----- the project and its history -----
  const [proj, setProjState] = useState(TL.emptyProject());
  const projRef = useRef(proj);
  const hist = useRef({ stack: [TL.emptyProject()], idx: 0 });
  const [, setHv] = useState(0);
  const sources = useRef({}); // sid -> { sid, duration, peaks, pps, title }
  const colorCount = useRef(0);

  // ----- what the screen shows -----
  const [sel, setSel] = useState(null);
  const [pos, setPos] = useState(0);
  const [pps, setPps] = useState(G.DEFAULT_PPS);
  const [scrollY, setScrollY] = useState(0);
  const [viewH, setViewH] = useState(320);
  const [win, setWin] = useState({ a: -10, b: 20 });
  const [playing, setPlaying] = useState(false);
  const [panel, setPanel] = useState(null); // volume | speed | adjust | eight | look | layers | choose
  const [pick, setPick] = useState('add'); // what the song list is for: add | overlay | replace
  const [busy, setBusy] = useState('');
  const [working, setWorking] = useState(false);
  const [fmtMenu, setFmtMenu] = useState(false);
  const [format, setFormat] = useState('m4a');
  const [exportName, setExportName] = useState('My mix');
  const [magnet, setMagnet] = useState(true); // snapping on/off
  const [snapLine, setSnapLine] = useState(null); // the time of the guide line shown while something snaps
  const [exportOpen, setExportOpen] = useState(false); // the Export page
  const [expStage, setExpStage] = useState('form'); // form | saving | done
  const [expError, setExpError] = useState('');
  const [cover, setCover] = useState(null); // { fullPath, fullBytes, smallPath, smallBytes, width, height }
  const [coverMode, setCoverMode] = useState('small'); // small = compressed, full = original
  const [coverBusy, setCoverBusy] = useState(false);
  const [meta, setMeta] = useState({ title: 'My mix', artist: '', album: '', albumArtist: '', genre: '', year: '', track: '', composer: '', comment: '' });
  const [result, setResult] = useState(null);
  const saving = expStage === 'saving';
  const [prog, setProg] = useState({ f: 0, stage: '' });
  const [songs, setSongs] = useState(null);
  const [query, setQuery] = useState('');
  const openedAt = useRef(0);

  const dur = TL.projectEnd(proj);
  const selClip = sel ? TL.findClip(proj, sel) : null;
  const selRow = selClip ? TL.layerIndex(proj, selClip.layer) : -1;

  // ----- history -----
  const pushHist = (next) => {
    const h = hist.current;
    const top = h.stack[h.idx];
    if (top === next || JSON.stringify(top) === JSON.stringify(next)) return;
    h.stack = h.stack.slice(0, h.idx + 1).concat([next]).slice(-60);
    h.idx = h.stack.length - 1;
    setHv((x) => x + 1);
  };
  const setProj = (next, commit) => {
    projRef.current = next;
    setProjState(next);
    if (commit) pushHist(next);
  };
  const restore = (snap) => {
    stopPlay();
    setProj(snap, false);
    setSel((s) => (s && snap.clips.some((c) => c.id === s) ? s : null));
    setHv((x) => x + 1);
  };
  const undo = () => {
    const h = hist.current;
    if (h.idx > 0) {
      h.idx -= 1;
      restore(h.stack[h.idx]);
    }
  };
  const redo = () => {
    const h = hist.current;
    if (h.idx < h.stack.length - 1) {
      h.idx += 1;
      restore(h.stack[h.idx]);
    }
  };
  const canUndo = hist.current.idx > 0;
  const canRedo = hist.current.idx < hist.current.stack.length - 1;

  // ----- sending the project to the engine (a moment after the last change) -----
  const sync = useRef({ timer: null, running: null, again: false, warned: false });
  const flush = () => {
    const s = sync.current;
    if (s.timer) {
      clearTimeout(s.timer);
      s.timer = null;
    }
    if (!AE) return Promise.resolve();
    if (s.running) {
      s.again = true;
      return s.running;
    }
    s.running = (async () => {
      try {
        do {
          s.again = false;
          setWorking(true);
          await AE.setProject(JSON.stringify(TL.toNative(projRef.current)));
        } while (s.again);
      } catch (e) {
        if (!s.warned) {
          s.warned = true;
          Alert.alert('Could not apply that', e && e.message ? e.message : 'Something went wrong.');
        }
      } finally {
        s.running = null;
        setWorking(false);
      }
    })();
    return s.running;
  };
  useEffect(() => {
    const s = sync.current;
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(flush, 130);
    return () => {
      if (s.timer) clearTimeout(s.timer);
    };
  }, [proj]);

  // ----- playing -----
  const live = useRef({});
  live.current = { pos: pos, pps: pps, scrollY: scrollY, sel: sel, dur: dur, playing: playing, proj: proj, W: W, PH: PH, viewH: viewH, magnet: magnet };

  const stopPlay = async () => {
    try {
      if (AE) await AE.stop();
    } catch (e) {}
    setPlaying(false);
  };

  const startPlay = async (from) => {
    if (!AE || live.current.dur <= 0) return;
    await flush();
    try {
      if (Engine.player && Engine.player.pause) Engine.player.pause(); // your music pauses while you edit
    } catch (e) {}
    try {
      const ok = await AE.play(from);
      setPlaying(!!ok);
    } catch (e) {
      Alert.alert('Could not play', e && e.message ? e.message : '');
    }
  };

  const togglePlay = async () => {
    cancelFling();
    if (playing) {
      try {
        const p = await AE.stop();
        if (p && p.position >= 0) setPos(p.position);
      } catch (e) {}
      setPlaying(false);
    } else {
      const from = pos >= dur - 0.05 ? 0 : pos;
      setPos(from);
      await startPlay(from);
    }
  };

  useEffect(() => {
    if (!playing || !AE) return undefined;
    const id = setInterval(async () => {
      try {
        const p = await AE.getPosition();
        if (p.position >= 0) setPos(p.position);
        if (p.ended || !p.playing) {
          setPlaying(false);
          if (p.ended) setPos(live.current.dur);
        }
      } catch (e) {}
    }, 40);
    return () => clearInterval(id);
  }, [playing]);

  useEffect(() => {
    if (pos > dur + 0.001) setPos(dur);
  }, [dur]);

  // ----- cleaning up when the editor closes -----
  useEffect(() => {
    return () => {
      const s = sync.current;
      if (s.timer) clearTimeout(s.timer);
      if (fling.current.raf) cancelAnimationFrame(fling.current.raf);
      (async () => {
        try {
          if (AE) {
            await AE.stop();
            await AE.release();
            await AE.clearExports();
          }
        } catch (e) {}
      })();
    };
  }, []);

  // ----- which part of the timeline gets its waveform drawn (the screen plus some room either side) -----
  useEffect(() => {
    const vis = W / pps;
    const a0 = pos - PH / pps;
    const b0 = pos + (W - PH) / pps;
    setWin((w) => (a0 > w.a + vis * 0.08 && b0 < w.b - vis * 0.08 ? w : { a: a0 - vis * 0.4, b: b0 + vis * 0.4 }));
  }, [pos, pps, W, PH]);

  // ----- going back / closing -----
  const requestClose = () => {
    if (saving) return;
    if (exportOpen) {
      setExportOpen(false);
      return;
    }
    if (fmtMenu) {
      setFmtMenu(false);
      return;
    }
    if (panel) {
      setPanel(null);
      return;
    }
    if (projRef.current.clips.length > 0) {
      Alert.alert('Leave the editor?', 'Your edits are not saved yet.', [
        { text: 'Keep editing', style: 'cancel' },
        { text: 'Leave', style: 'destructive', onPress: onClose },
      ]);
    } else onClose();
  };
  const backRef = useRef(requestClose);
  backRef.current = requestClose;
  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('audioEditorBack', () => backRef.current());
    return () => sub.remove();
  }, []);

  // ----- choosing songs -----
  const openChoose = async (mode, focusSearch) => {
    await stopPlay();
    setPick(mode);
    setQuery('');
    openedAt.current = Date.now();
    setPanel('choose');
  };

  useEffect(() => {
    if (panel !== 'choose' || songs) return undefined;
    let alive = true;
    (async () => {
      try {
        const perm = await MediaLibrary.getPermissionsAsync();
        if (!perm.granted) await MediaLibrary.requestPermissionsAsync();
        let after;
        let more = true;
        const all = [];
        while (more) {
          const p = await MediaLibrary.getAssetsAsync({ mediaType: MediaLibrary.MediaType.audio, first: 1000, after });
          all.push(...p.assets);
          after = p.endCursor;
          more = p.hasNextPage;
        }
        const list = all
          .map((a) => ({ id: String(a.id), uri: a.uri, filename: a.filename || '', title: cleanTitle(a.filename || ''), duration: a.duration || 0 }))
          .sort((a, b) => (a.title.toLowerCase() < b.title.toLowerCase() ? -1 : 1));
        if (alive) setSongs(list);
      } catch (e) {
        if (alive) setSongs([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [panel]);

  const chooseSong = async (item) => {
    if (Date.now() - openedAt.current < 450) return; // ignore the tap that opened this list
    setPanel(null);
    await stopPlay();
    setBusy('Opening the song…');
    try {
      const r = await AE.loadSource(item.uri);
      const src = { sid: r.sid, duration: r.duration, peaks: r.peaks, pps: r.peaksPerSec || 25, title: item.title || 'Audio' };
      sources.current[r.sid] = src;
      const cur = projRef.current;
      if (pick === 'replace' && sel) {
        let next = TL.replaceSource(cur, sel, src);
        next = TL.resolveOverlap(next, sel);
        setProj(next, true);
      } else {
        const color = TL.PALETTE[colorCount.current % TL.PALETTE.length].id;
        colorCount.current += 1;
        const clip = TL.makeClip(src, { color: color });
        const res = pick === 'overlay' && sel ? TL.addBelow(cur, sel, clip) : TL.addInFront(cur, clip, live.current.pos);
        setProj(res.project, true);
        setSel(res.id);
      }
    } catch (e) {
      Alert.alert('Could not open this song', e && e.message ? e.message : 'Try another song.');
    }
    setBusy('');
  };

  // ----- the toolbar actions -----
  const canSplit = !!selClip && pos > selClip.start + 0.05 && pos < TL.clipEnd(selClip) - 0.05;

  const doSplit = () => {
    if (!selClip) return;
    stopPlay();
    const r = TL.splitAt(projRef.current, selClip.id, pos);
    if (!r) {
      Alert.alert('Move the playhead onto the strip', 'Drag the timeline so the white line sits where you want to split.');
      return;
    }
    setProj(r.project, true);
    setSel(r.id);
  };
  const doDuplicate = () => {
    if (!selClip) return;
    const r = TL.duplicate(projRef.current, selClip.id);
    if (r) {
      setProj(r.project, true);
      setSel(r.id);
    }
  };
  const doDelete = () => {
    if (!selClip) return;
    stopPlay();
    setProj(TL.removeClip(projRef.current, selClip.id), true);
    setSel(null);
    setPanel(null);
  };

  // changing one setting of the selected strip: while dragging (commit false), and when the finger lifts (commit true)
  const setProp = (patch, commit) => {
    if (!sel) return;
    let next = TL.patchClip(projRef.current, sel, patch);
    if (commit && patch.speed !== undefined) next = TL.resolveOverlap(next, sel);
    setProj(next, !!commit);
  };
  const endProp = () => {
    pushHist(projRef.current);
  };

  // ----- touching the timeline -----
  const gest = useRef({ mode: 'none' });
  const fling = useRef({ raf: 0 });
  const snapRef = useRef({ at: null, tickAt: null });

  const maxScrollOf = (g) => Math.max(0, g.proj.layers.length * G.ROW_H + G.TOP_PAD + 30 - (g.viewH - G.RULER_H));

  const cancelFling = () => {
    if (fling.current.raf) {
      cancelAnimationFrame(fling.current.raf);
      fling.current.raf = 0;
    }
  };

  // Inertia: when you let go while moving, the timeline keeps gliding and slows down smoothly.
  // The numbers are the usual ones: the speed fades by 0.998 every millisecond (iOS "normal" deceleration; Android's fling feels the same),
  // flings slower than 50 dp/s do not start (Android's minimum fling speed) and none goes faster than 8000 dp/s (Android's maximum).
  const startFling = (axis, v0, from) => {
    cancelFling();
    let v = clamp(v0, -8000, 8000);
    if (Math.abs(v) < 50) return;
    let last = Date.now();
    let cur = from;
    const step = () => {
      const now = Date.now();
      const dt = Math.min(48, now - last);
      last = now;
      v *= Math.pow(0.998, dt);
      const g = live.current;
      let hitEdge = false;
      if (axis === 'x') {
        const top = Math.max(0, g.dur);
        const nx = clamp(cur - (v * dt) / 1000 / g.pps, 0, top);
        hitEdge = nx <= 0 || nx >= top;
        cur = nx;
        setPos(nx);
      } else {
        const mx = maxScrollOf(g);
        const ny = clamp(cur - (v * dt) / 1000, 0, mx);
        hitEdge = ny <= 0 || ny >= mx;
        cur = ny;
        setScrollY(ny);
      }
      if (hitEdge || Math.abs(v) < 12) {
        fling.current.raf = 0;
        return;
      }
      fling.current.raf = requestAnimationFrame(step);
    };
    fling.current.raf = requestAnimationFrame(step);
  };

  // the guide line while something snaps, and the tick you feel the moment it snaps
  const showSnap = (at) => {
    if (snapRef.current.at !== at) {
      snapRef.current.at = at;
      setSnapLine(at);
    }
  };
  const noteSnap = (isSnapped, at) => {
    if (isSnapped) {
      if (snapRef.current.tickAt !== at) {
        snapRef.current.tickAt = at;
        tick('tick');
      }
    } else snapRef.current.tickAt = null;
  };

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const g = live.current;
        const wasFlinging = fling.current.raf !== 0;
        cancelFling(); // touching the timeline stops the glide
        const x = e.nativeEvent.locationX;
        const y = e.nativeEvent.locationY;
        const v = { pos: g.pos, pps: g.pps, ph: g.PH, scrollY: g.scrollY };
        const hit = TL.hitTest(projRef.current, g.sel, x, y, v);
        const s = { mode: 'pending', hit: hit, x0: x, y0: y, pos0: g.pos, scroll0: g.scrollY, pps0: g.pps, pd0: 0, base: null, row0: 0, room: null, lp: null, dirty: false, ignoreTap: wasFlinging, last: g.pos, lastScroll: g.scrollY };
        gest.current = s;
        if (hit.type === 'clip') {
          s.lp = setTimeout(() => {
            if (gest.current === s && s.mode === 'pending') {
              const c = TL.findClip(projRef.current, hit.id);
              if (!c) return;
              s.mode = 'move';
              s.base = c;
              s.row0 = TL.layerIndex(projRef.current, c.layer);
              tick('pick');
              setSel(c.id);
              stopPlay();
            }
          }, 380);
        }
      },
      onPanResponderMove: (e, gs) => {
        const s = gest.current;
        const g = live.current;
        const t = e.nativeEvent.touches;
        if (t && t.length >= 2) {
          const d = Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
          if (s.mode !== 'pinch') {
            if (s.lp) clearTimeout(s.lp);
            s.mode = 'pinch';
            s.pd0 = d;
            s.pps0 = g.pps;
          } else if (s.pd0 > 10) {
            setPps(TL.clampPps((s.pps0 * d) / s.pd0));
          }
          return;
        }
        if (s.mode === 'pinch' || s.mode === 'none') return;

        if (s.mode === 'pending') {
          if (Math.hypot(gs.dx, gs.dy) < 7) return;
          if (s.lp) clearTimeout(s.lp);
          const maxScroll = maxScrollOf(g);
          if (s.hit.type === 'trimL' || s.hit.type === 'trimR') {
            const c = TL.findClip(projRef.current, s.hit.id);
            if (c) {
              s.mode = s.hit.type;
              s.base = c;
              s.room = TL.room(projRef.current, c.id);
              stopPlay();
            }
          }
          if (s.mode === 'pending') {
            if (maxScroll > 0 && Math.abs(gs.dy) > Math.abs(gs.dx)) s.mode = 'vscroll';
            else {
              s.mode = 'scrub';
              if (g.playing) stopPlay();
            }
          }
        }

        if (s.mode === 'scrub') {
          let np = clamp(s.pos0 - gs.dx / g.pps, 0, Math.max(0, g.dur));
          if (g.magnet) {
            const sn = TL.snapNearest(np, TL.snapPoints(projRef.current, null, null), g.pps);
            noteSnap(sn.snapped, sn.at);
            if (sn.snapped) np = clamp(sn.t, 0, Math.max(0, g.dur));
          }
          s.last = np;
          setPos(np);
        } else if (s.mode === 'vscroll') {
          s.lastScroll = clamp(s.scroll0 - gs.dy, 0, maxScrollOf(g));
          setScrollY(s.lastScroll);
        } else if (s.mode === 'move' && s.base) {
          const c0 = s.base;
          const len = TL.clipLen(c0);
          let ns = Math.max(0, c0.start + gs.dx / g.pps);
          let at = null;
          if (g.magnet) {
            const sm = TL.snapMove(ns, len, TL.snapPoints(projRef.current, c0.id, g.pos), g.pps);
            noteSnap(sm.snapped, sm.at);
            if (sm.snapped) {
              ns = sm.start;
              at = sm.at;
            }
          }
          showSnap(at);
          const layers = projRef.current.layers;
          const row = clamp(s.row0 + Math.round(gs.dy / G.ROW_H), 0, layers.length - 1);
          setProj(TL.patchClip(projRef.current, c0.id, { start: ns, layer: layers[row].id }), false);
          s.dirty = true;
        } else if ((s.mode === 'trimL' || s.mode === 'trimR') && s.base) {
          const c0 = s.base;
          const sp = c0.speed || 1;
          const src = sources.current[c0.sid];
          const dt = gs.dx / g.pps;
          const pts = g.magnet ? TL.snapPoints(projRef.current, c0.id, g.pos) : [];
          if (s.mode === 'trimL') {
            const lowest = Math.max(s.room.minStart, c0.start - c0.in / sp, 0);
            const highest = TL.clipEnd(c0) - G.MIN_LEN;
            let ns = c0.start + dt;
            const sn = g.magnet ? TL.snapNearest(ns, pts, g.pps) : { snapped: false };
            if (sn.snapped) ns = sn.t;
            ns = clamp(ns, lowest, Math.max(lowest, highest));
            const on = sn.snapped && Math.abs(ns - sn.t) < 1e-6;
            noteSnap(on, sn.at);
            showSnap(on ? sn.at : null);
            setProj(TL.patchClip(projRef.current, c0.id, { start: ns, in: c0.in + (ns - c0.start) * sp }), false);
          } else {
            const srcDur = src ? src.duration : c0.out;
            const highest = Math.min(s.room.maxEnd, c0.start + (srcDur - c0.in) / sp);
            const lowest = c0.start + G.MIN_LEN;
            let ne = TL.clipEnd(c0) + dt;
            const sn = g.magnet ? TL.snapNearest(ne, pts, g.pps) : { snapped: false };
            if (sn.snapped) ne = sn.t;
            ne = clamp(ne, lowest, Math.max(lowest, highest));
            const on = sn.snapped && Math.abs(ne - sn.t) < 1e-6;
            noteSnap(on, sn.at);
            showSnap(on ? sn.at : null);
            setProj(TL.patchClip(projRef.current, c0.id, { out: c0.in + (ne - c0.start) * sp }), false);
          }
          s.dirty = true;
        }
      },
      onPanResponderRelease: (e, gs) => finishTouch(gs),
      onPanResponderTerminate: () => finishTouch(null),
    })
  ).current;

  const finishTouch = (gs) => {
    const s = gest.current;
    const g = live.current;
    if (s.lp) clearTimeout(s.lp);
    if (snapRef.current.at !== null) {
      snapRef.current.at = null;
      setSnapLine(null);
    }
    snapRef.current.tickAt = null;
    if (s.mode === 'pending') {
      // a tap (a tap that only stopped a glide does nothing else)
      if (!s.ignoreTap) {
        if (s.hit.type === 'clip') setSel(s.hit.id);
        else if (s.hit.type === 'ruler') setPos(clamp(TL.xToTime(s.x0, { pos: g.pos, pps: g.pps, ph: g.PH }), 0, Math.max(0, g.dur)));
        else if (projRef.current.clips.length === 0) openChoose('add');
        else if (s.hit.type === 'none') setSel(null);
      }
    } else if (s.mode === 'scrub' && gs) {
      startFling('x', gs.vx * 1000, s.last);
    } else if (s.mode === 'vscroll' && gs) {
      startFling('y', gs.vy * 1000, s.lastScroll);
    } else if (s.dirty) {
      let next = projRef.current;
      if (s.base) next = TL.resolveOverlap(next, s.base.id);
      setProj(next, true);
    }
    gest.current = { mode: 'none' };
  };

  // ----- saving (the Export page) -----
  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('AudioEditorProgress', (m) => setProg({ f: m.fraction, stage: m.stage }));
    return () => sub.remove();
  }, []);

  const openExport = async () => {
    if (dur <= 0) {
      Alert.alert('Nothing to export yet', 'Add some audio first.');
      return;
    }
    await stopPlay();
    setExpError('');
    setExpStage('form');
    setResult(null);
    setExportOpen(true);
  };

  const pickCover = async () => {
    if (!ImagePicker) {
      setExpError('The picture picker is not part of this build.');
      return;
    }
    try {
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 1 });
      if (res.canceled || !res.assets || !res.assets[0]) return;
      setExpError('');
      setCoverBusy(true);
      const info = await AE.prepareCover(res.assets[0].uri);
      setCover(info);
      setCoverMode('small');
    } catch (e) {
      setExpError(e && e.message ? e.message : 'Could not read that picture.');
    }
    setCoverBusy(false);
  };

  const doExport = async () => {
    await stopPlay();
    setExpError('');
    setExpStage('saving');
    setProg({ f: 0, stage: 'Starting' });
    try {
      await flush();
      const fileName = String(exportName || '').replace(/[\\/:*?"<>|]/g, '_').trim().slice(0, 100) || 'My mix';
      const ext = format === 'wav' ? '.wav' : '.m4a';
      const details = JSON.stringify({ ...meta, title: (meta.title || '').trim() || fileName });
      const coverPath = cover ? (coverMode === 'full' ? cover.fullPath : cover.smallPath) : '';
      const res = format === 'wav' ? await AE.exportWav(fileName, details, coverPath) : await AE.exportM4a(fileName, details, coverPath);
      setProg({ f: 1, stage: 'Putting it in your Music folder' });
      await saveFile(res.path, fileName + ext, format === 'wav' ? 'audio/wav' : 'audio/mp4', true);
      try {
        await AE.clearExports();
      } catch (e) {}
      setResult({ name: fileName + ext, bytes: res.bytes, tagged: !!res.tagged, tagError: res.tagError || '' });
      setExpStage('done');
    } catch (e) {
      setExpError(e && e.message ? e.message : 'Something went wrong while saving.');
      setExpStage('form');
    }
  };

  // ---------------------------------------------------------------- drawing the timeline

  const rowsH = proj.layers.length * G.ROW_H + G.TOP_PAD + 30;
  const maxScroll = Math.max(0, rowsH - (viewH - G.RULER_H));
  const scrollNow = clamp(scrollY, 0, maxScroll);
  useEffect(() => {
    if (scrollY !== scrollNow) setScrollY(scrollNow);
  }, [scrollNow]);

  const marks = TL.rulerMarks(pps, pos - (PH + 90) / pps, pos + (W - PH + 90) / pps);

  const strips = proj.clips
    .filter((c) => TL.clipEnd(c) > win.a && c.start < win.b)
    .map((c) => {
      const li = TL.layerIndex(proj, c.layer);
      const layer = proj.layers[li];
      const anySolo = proj.layers.some((l) => l.solo);
      const dim = layer ? (anySolo ? !layer.solo : layer.mute) : false;
      return <Strip key={c.id} c={c} src={sources.current[c.sid]} pps={pps} winA={win.a} winB={win.b} top={G.TOP_PAD + li * G.ROW_H} dim={dim} />;
    });

  let selOverlay = null;
  if (selClip && selRow >= 0) {
    const F = G.FRAME;
    const x0 = selClip.start * pps;
    const w = TL.clipLen(selClip) * pps;
    const top = G.TOP_PAD + selRow * G.ROW_H - F;
    const hh = G.STRIP_H + 2 * F;
    const handle = (left, side) => (
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: left,
          top: top,
          width: G.HANDLE_W,
          height: hh,
          backgroundColor: '#fff',
          borderTopLeftRadius: side === 'l' ? 8 : 0,
          borderBottomLeftRadius: side === 'l' ? 8 : 0,
          borderTopRightRadius: side === 'r' ? 8 : 0,
          borderBottomRightRadius: side === 'r' ? 8 : 0,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: 2, height: 14, borderRadius: 1, backgroundColor: '#9a9a9f' }} />
      </View>
    );
    selOverlay = (
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0 }}>
        <View pointerEvents="none" style={{ position: 'absolute', left: x0, top: top, width: w, height: hh, borderTopWidth: F, borderBottomWidth: F, borderColor: '#fff' }} />
        {handle(x0 - G.HANDLE_W, 'l')}
        {handle(x0 + w, 'r')}
      </View>
    );
  }

  const timeline = (
    <View
      onLayout={(e) => setViewH(e.nativeEvent.layout.height)}
      style={{ flex: 1, backgroundColor: C.timeline, overflow: 'hidden' }}
      {...pan.panHandlers}
    >
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}>
        {/* the strips */}
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: G.RULER_H, bottom: 0, overflow: 'hidden' }}>
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width: 1, height: 1, transform: [{ translateX: PH - pos * pps }, { translateY: -scrollNow }] }}>
            {strips}
            {selOverlay}
            {snapLine !== null ? <View pointerEvents="none" style={{ position: 'absolute', left: snapLine * pps - 1, top: scrollNow, width: 2, height: viewH, backgroundColor: C.accent }} /> : null}
          </View>
        </View>

        {proj.clips.length === 0 ? (
          <View pointerEvents="none" style={{ position: 'absolute', left: PH + 12, right: 16, top: G.RULER_H + G.TOP_PAD, height: G.STRIP_H, borderRadius: 7, borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#4a4a4e', alignItems: 'center', justifyContent: 'center', flexDirection: 'row' }}>
            <Ionicons name="add" size={22} color={C.soft} />
            <Text style={{ color: C.soft, fontSize: 14, fontWeight: '600', marginLeft: 6 }}>Add audio</Text>
          </View>
        ) : null}

        {/* the ruler */}
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, height: G.RULER_H, backgroundColor: C.ruler }}>
          <View pointerEvents="none" style={{ position: 'absolute', left: PH - 8, right: 0, top: 0, bottom: 0, overflow: 'hidden' }}>
            {marks.labels.map((t) => (
              <Text key={'l' + t} style={{ position: 'absolute', left: (t - pos) * pps + 1, top: 5, color: C.muted, fontSize: 13 }} numberOfLines={1}>
                {TL.clock(t)}
              </Text>
            ))}
            {marks.dots.map((t) => (
              <View key={'d' + t} style={{ position: 'absolute', left: (t - pos) * pps + 16, top: 12, width: 4, height: 4, borderRadius: 2, backgroundColor: '#5f5f63' }} />
            ))}
          </View>
          <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: PH - 8, backgroundColor: C.ruler, justifyContent: 'center', paddingLeft: 12 }}>
            <Text style={{ color: C.text, fontSize: 13 }} numberOfLines={1}>
              {TL.clock(pos)}
              <Text style={{ color: C.muted }}> / {TL.clock(dur)}</Text>
            </Text>
          </View>
        </View>

        {/* the playhead */}
        <View pointerEvents="none" style={{ position: 'absolute', left: PH - 1, top: G.RULER_H, bottom: 0, width: 2, backgroundColor: '#fff' }} />
      </View>
    </View>
  );

  // ---------------------------------------------------------------- the bottom: toolbar and panels

  const toolW = Math.max(50, Math.floor(W / 8));
  const toolbar = (
    <View style={{ backgroundColor: C.bottom, borderTopWidth: 1, borderTopColor: C.line }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        {selClip ? (
          <>
            <Tool w={toolW} icon="split" label="Split" onPress={doSplit} disabled={!canSplit} />
            <Tool w={toolW} icon="volume-medium-outline" label="Volume" onPress={() => setPanel('volume')} />
            <Tool w={toolW} icon="speedometer-outline" label="Speed" onPress={() => setPanel('speed')} />
            <Tool w={toolW} icon="options-outline" label="Adjust" onPress={() => setPanel('adjust')} />
            <Tool w={toolW} icon="headset-outline" label="8D" active={!!selClip.eight} onPress={() => setPanel('eight')} />
            <Tool w={toolW} icon="copy-outline" label="Duplicate" onPress={doDuplicate} />
            <Tool w={toolW} icon="sync-outline" label="Replace" onPress={() => openChoose('replace')} />
            <Tool w={toolW} icon="eye-outline" label="Look" onPress={() => setPanel('look')} />
            <Tool w={toolW} icon="trash-outline" label="Delete" onPress={doDelete} />
            <Tool w={toolW} icon="albums-outline" label="Overlay" onPress={() => openChoose('overlay')} />
            <Tool w={toolW} icon="add-circle-outline" label="Add" onPress={() => openChoose('add')} />
          </>
        ) : (
          <Tool w={toolW} icon="add-circle-outline" label="Add" onPress={() => openChoose('add')} />
        )}
      </ScrollView>
    </View>
  );

  const sheetStyle = { backgroundColor: C.bottom, borderTopWidth: 1, borderTopColor: C.line, paddingHorizontal: 18, paddingTop: 14, paddingBottom: 12 };
  const closePanel = () => setPanel(null);
  const sec = (v) => v.toFixed(1) + ' s';
  const sgn = (v, unit) => (v > 0 ? '+' : '') + v + unit;

  let inline = null;
  if (selClip && panel === 'volume') {
    const maxFade = Math.max(0.5, Math.min(10, TL.clipLen(selClip) / 2));
    inline = (
      <View style={sheetStyle}>
        <PanelBar title="Volume" onDone={closePanel} />
        <MiniSlider label="Volume" value={selClip.vol} min={0} max={200} step={1} show={(v) => v + '%'} onChange={(v) => setProp({ vol: v }, false)} onEnd={endProp} />
        <MiniSlider label="Fade in" value={Math.min(selClip.fadeIn, maxFade)} min={0} max={maxFade} step={0.1} show={sec} onChange={(v) => setProp({ fadeIn: v }, false)} onEnd={endProp} />
        <MiniSlider label="Fade out" value={Math.min(selClip.fadeOut, maxFade)} min={0} max={maxFade} step={0.1} show={sec} onChange={(v) => setProp({ fadeOut: v }, false)} onEnd={endProp} />
      </View>
    );
  } else if (selClip && panel === 'speed') {
    inline = (
      <View style={sheetStyle}>
        <PanelBar title="Speed" onDone={closePanel} />
        <MiniSlider label="Speed" value={selClip.speed} min={0.25} max={4} step={0.05} show={(v) => v.toFixed(2) + 'x'} lazy onEnd={(v) => setProp({ speed: v }, true)} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 2 }}>
          {[0.5, 0.75, 1, 1.25, 1.5, 2].map((f) => (
            <Chip key={f} label={f + 'x'} on={Math.abs(selClip.speed - f) < 0.001} onPress={() => setProp({ speed: f }, true)} />
          ))}
        </View>
        <ToggleRow label="Keep the pitch" sub={selClip.keep ? 'Faster or slower, same voice' : 'The pitch changes with the speed, like a tape'} on={selClip.keep} onPress={() => setProp({ keep: !selClip.keep }, true)} />
      </View>
    );
  } else if (selClip && panel === 'adjust') {
    const panText = (v) => (v === 0 ? 'Center' : v < 0 ? 'Left ' + Math.abs(v) : 'Right ' + v);
    inline = (
      <View style={sheetStyle}>
        <PanelBar
          title="Adjust"
          onDone={closePanel}
          right={
            <TouchableOpacity onPress={() => setProp({ pitch: 0, bass: 0, treble: 0, pan: 0, rev: false }, true)}>
              <Text style={{ color: C.accent, fontWeight: '700', fontSize: 14 }}>Reset</Text>
            </TouchableOpacity>
          }
        />
        <ScrollView style={{ maxHeight: Math.max(170, winH * 0.42) }} showsVerticalScrollIndicator={false}>
          <MiniSlider lazy bipolar label="Pitch" value={selClip.pitch} min={-12} max={12} step={1} show={(v) => sgn(v, ' st')} onEnd={(v) => setProp({ pitch: v }, true)} />
          <MiniSlider lazy bipolar label="Bass" value={selClip.bass} min={-12} max={12} step={1} show={(v) => sgn(v, ' dB')} onEnd={(v) => setProp({ bass: v }, true)} />
          <MiniSlider lazy bipolar label="Treble" value={selClip.treble} min={-12} max={12} step={1} show={(v) => sgn(v, ' dB')} onEnd={(v) => setProp({ treble: v }, true)} />
          <MiniSlider bipolar label="Balance" value={Math.round(selClip.pan * 100)} min={-100} max={100} step={5} show={panText} onChange={(v) => setProp({ pan: v / 100 }, false)} onEnd={endProp} />
          <ToggleRow label="Reverse" sub="Plays the strip backwards" on={selClip.rev} onPress={() => setProp({ rev: !selClip.rev }, true)} />
        </ScrollView>
      </View>
    );
  } else if (selClip && panel === 'eight') {
    const pct = (v) => Math.round(v * 100) + '%';
    inline = (
      <View style={sheetStyle}>
        <PanelBar
          title="8D audio"
          onDone={closePanel}
          right={
            selClip.eight ? (
              <TouchableOpacity onPress={() => setProp({ e8speed: 0.5, e8int: 0.85, e8room: 0.65, e8rev: 0.6 }, true)}>
                <Text style={{ color: C.accent, fontWeight: '700', fontSize: 14 }}>Reset</Text>
              </TouchableOpacity>
            ) : null
          }
        />
        <ScrollView style={{ maxHeight: Math.max(170, winH * 0.42) }} showsVerticalScrollIndicator={false}>
          <ToggleRow label="8D audio" sub="The sound circles around your head. Best with headphones." on={selClip.eight} onPress={() => setProp({ eight: !selClip.eight }, true)} />
          {selClip.eight ? (
            <View style={{ marginTop: 4 }}>
              <MiniSlider lazy label="Rotation speed" value={Math.round(selClip.e8speed * 100)} min={0} max={100} step={1} show={(v) => v + '%'} onEnd={(v) => setProp({ e8speed: v / 100 }, true)} />
              <MiniSlider lazy label="Movement intensity" value={Math.round(selClip.e8int * 100)} min={0} max={100} step={1} show={(v) => v + '%'} onEnd={(v) => setProp({ e8int: v / 100 }, true)} />
              <MiniSlider lazy label="Room size" value={Math.round(selClip.e8room * 100)} min={0} max={100} step={1} show={(v) => v + '%'} onEnd={(v) => setProp({ e8room: v / 100 }, true)} />
              <MiniSlider lazy label="Reverb" value={Math.round(selClip.e8rev * 100)} min={0} max={100} step={1} show={(v) => v + '%'} onEnd={(v) => setProp({ e8rev: v / 100 }, true)} />
            </View>
          ) : null}
        </ScrollView>
      </View>
    );
  } else if (selClip && panel === 'look') {
    inline = (
      <View style={sheetStyle}>
        <PanelBar title="Look" onDone={closePanel} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {TL.PALETTE.map((p) => {
            const on = selClip.color === p.id;
            return (
              <TouchableOpacity key={p.id} onPress={() => setProp({ color: p.id }, true)} activeOpacity={0.8} style={{ width: 52, alignItems: 'center', marginBottom: 12 }}>
                <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: p.bar, borderWidth: on ? 3 : 0, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
                  {on ? <Ionicons name="checkmark" size={20} color="#fff" /> : null}
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
        <TouchableOpacity onPress={() => setProj(TL.setColorAll(projRef.current, selClip.color), true)} style={{ alignSelf: 'flex-start', paddingHorizontal: 14, paddingVertical: 9, borderRadius: 15, backgroundColor: C.chip }}>
          <Text style={{ color: C.text, fontWeight: '700', fontSize: 13 }}>Use this colour on every strip</Text>
        </TouchableOpacity>
      </View>
    );
  } else if (panel === 'layers') {
    inline = (
      <View style={sheetStyle}>
        <PanelBar title="Layers" onDone={closePanel} />
        {proj.layers.length === 0 ? <Text style={{ color: C.muted, fontSize: 13, paddingVertical: 10 }}>No layers yet. Add audio and it appears here.</Text> : null}
        <ScrollView style={{ maxHeight: Math.max(150, winH * 0.34) }} showsVerticalScrollIndicator={false}>
          {proj.layers.map((l, i) => {
            const inLayer = proj.clips.filter((c) => c.layer === l.id);
            const first = inLayer[0];
            return (
              <View key={l.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 5 }}>
                <TouchableOpacity onPress={() => first && setSel(first.id)} style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
                  <View style={{ width: 14, height: 30, borderRadius: 5, backgroundColor: first ? TL.colorOf(first.color).bar : C.chip, marginRight: 10, borderWidth: first && sel === first.id ? 2 : 0, borderColor: '#fff' }} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: C.text, fontSize: 14, fontWeight: '600' }}>Layer {i + 1}</Text>
                    <Text style={{ color: C.muted, fontSize: 11 }} numberOfLines={1}>
                      {inLayer.map((c) => c.title).join(', ')}
                    </Text>
                  </View>
                </TouchableOpacity>
                <IconBtn name={l.mute ? 'volume-mute' : 'volume-high-outline'} active={l.mute} onPress={() => setProj(TL.patchLayer(projRef.current, l.id, { mute: !l.mute }), true)} />
                <SoloBtn on={l.solo} onPress={() => setProj(TL.patchLayer(projRef.current, l.id, { solo: !l.solo }), true)} />
                <IconBtn name="chevron-up" disabled={i === 0} onPress={() => setProj(TL.moveLayer(projRef.current, l.id, -1), true)} />
                <IconBtn name="chevron-down" disabled={i === proj.layers.length - 1} onPress={() => setProj(TL.moveLayer(projRef.current, l.id, 1), true)} />
                <IconBtn
                  name="trash-outline"
                  onPress={() => {
                    setProj(TL.removeLayer(projRef.current, l.id), true);
                    setSel((s) => (s && inLayer.some((c) => c.id === s) ? null : s));
                  }}
                />
              </View>
            );
          })}
        </ScrollView>
      </View>
    );
  }

  // ---------------------------------------------------------------- sheets over the screen (song list, saving)

  const q = query.trim().toLowerCase();
  const shown = songs ? songs.filter((s) => !q || (s.title + ' ' + s.filename).toLowerCase().indexOf(q) >= 0).slice(0, 300) : [];
  const pickTitle = pick === 'replace' ? 'Replace with…' : pick === 'overlay' ? 'Overlay audio' : 'Add audio';

  const choosePanel = (
    <View style={{ height: winH * 0.66 }}>
      <Text style={{ color: C.text, fontSize: 18, fontWeight: '800', marginBottom: 10 }}>{pickTitle}</Text>
      <TextInput value={query} onChangeText={setQuery} placeholder="Search songs…" placeholderTextColor={C.muted} style={{ height: 42, borderRadius: 12, paddingHorizontal: 14, backgroundColor: C.chip, color: C.text, marginBottom: 6 }} />
      {!songs ? <ActivityIndicator color={C.accent} style={{ marginTop: 24 }} /> : null}
      {songs && songs.length === 0 ? <Text style={{ color: C.muted, textAlign: 'center', marginTop: 24 }}>No songs found.</Text> : null}
      <FlatList
        data={shown}
        keyExtractor={(it) => it.id}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <TouchableOpacity onPress={() => chooseSong(item)} style={{ paddingVertical: 11 }}>
            <Text style={{ color: C.text, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>
              {item.title}
            </Text>
            <Text style={{ color: C.muted, fontSize: 12, marginTop: 2 }} numberOfLines={1}>
              {item.duration ? TL.fmtLong(item.duration) + '  ' : ''}
              {item.filename}
            </Text>
          </TouchableOpacity>
        )}
      />
    </View>
  );

  const sheet =
    panel === 'choose' ? (
      <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, justifyContent: 'flex-end' }}>
        <TouchableOpacity activeOpacity={1} onPress={() => setPanel(null)} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' }} />
        <View style={{ backgroundColor: C.bottom, borderTopLeftRadius: 22, borderTopRightRadius: 22, maxHeight: winH * 0.78, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 10 }}>{choosePanel}</View>
      </View>
    ) : null;

  // ---------------------------------------------------------------- the whole screen

  if (!AE) {
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
        <TouchableOpacity onPress={onClose} style={{ width: 52, height: 52, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="close" size={28} color={C.text} />
        </TouchableOpacity>
        <Text style={{ color: C.muted, padding: 24, textAlign: 'center' }}>The audio editor is not part of this build of the app.</Text>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      {/* top bar */}
      <View style={{ flexDirection: 'row', alignItems: 'center', height: 50, paddingHorizontal: 10 }}>
        <TouchableOpacity onPress={requestClose} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={{ width: 41, height: 41, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="close" size={30} color={C.text} />
        </TouchableOpacity>
        <TouchableOpacity onPress={() => openChoose('add', true)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={{ width: 41, height: 41, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="search-outline" size={26} color={C.text} />
        </TouchableOpacity>
        <View style={{ flex: 1 }} />
        {working ? <ActivityIndicator size="small" color={C.muted} style={{ marginRight: 10 }} /> : null}
        <TouchableOpacity onPress={() => setFmtMenu(!fmtMenu)} activeOpacity={0.8} style={{ height: 32, paddingHorizontal: 10, borderRadius: 10, backgroundColor: '#2a2a2c', flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ color: C.text, fontSize: 15, fontWeight: '600' }}>{format === 'wav' ? 'WAV' : 'M4A'}</Text>
          <Ionicons name="caret-down" size={11} color={C.text} style={{ marginLeft: 5 }} />
        </TouchableOpacity>
        <TouchableOpacity onPress={openExport} activeOpacity={0.85} style={{ height: 32, paddingHorizontal: 11, borderRadius: 10, backgroundColor: C.accent, marginLeft: 10, justifyContent: 'center' }}>
          <Text style={{ color: '#fff', fontSize: 15, fontWeight: '700' }}>Export</Text>
        </TouchableOpacity>
      </View>

      {/* the empty band where the layers button sits (and the name of the chosen strip) */}
      <View style={{ height: 58, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 }}>
        <Text style={{ flex: 1, color: C.muted, fontSize: 13, marginRight: 12 }} numberOfLines={1}>
          {selClip ? selClip.title + '  ·  ' + TL.fmtLong(TL.clipLen(selClip)) : ''}
        </Text>
        <TouchableOpacity onPress={() => setPanel(panel === 'layers' ? null : 'layers')} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <Ionicons name="layers-outline" size={28} color={panel === 'layers' ? C.accent : C.text} />
        </TouchableOpacity>
      </View>

      {timeline}

      {/* play, undo, redo */}
      <View style={{ height: 52, backgroundColor: C.bottom, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
        <TouchableOpacity onPress={togglePlay} disabled={dur <= 0} hitSlop={{ top: 10, bottom: 10, left: 20, right: 20 }} style={{ opacity: dur <= 0 ? 0.4 : 1 }}>
          <Ionicons name={playing ? 'pause-outline' : 'play-outline'} size={32} color={C.text} />
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setMagnet(!magnet)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 14 }} style={{ position: 'absolute', left: 16, padding: 6 }}>
          <Ionicons name={magnet ? 'magnet' : 'magnet-outline'} size={25} color={magnet ? C.accent : C.muted} />
        </TouchableOpacity>
        <View style={{ position: 'absolute', right: 14, flexDirection: 'row', alignItems: 'center' }}>
          <TouchableOpacity onPress={undo} disabled={!canUndo} hitSlop={{ top: 10, bottom: 10, left: 10, right: 6 }} style={{ padding: 6, opacity: canUndo ? 1 : 0.35 }}>
            <Ionicons name="arrow-undo-outline" size={27} color={C.text} />
          </TouchableOpacity>
          <TouchableOpacity onPress={redo} disabled={!canRedo} hitSlop={{ top: 10, bottom: 10, left: 6, right: 10 }} style={{ padding: 6, marginLeft: 8, opacity: canRedo ? 1 : 0.35 }}>
            <Ionicons name="arrow-redo-outline" size={27} color={C.text} />
          </TouchableOpacity>
        </View>
      </View>

      {inline || toolbar}

      {/* the format menu (the pill next to Export) */}
      {fmtMenu ? (
        <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}>
          <TouchableOpacity activeOpacity={1} onPress={() => setFmtMenu(false)} style={{ flex: 1 }} />
          <View style={{ position: 'absolute', top: insets.top + 46, right: 92, width: 210, borderRadius: 14, backgroundColor: '#2a2a2c', paddingVertical: 6 }}>
            {[
              ['m4a', 'M4A', 'Small file'],
              ['wav', 'WAV', 'Full quality'],
            ].map((x) => (
              <TouchableOpacity
                key={x[0]}
                onPress={() => {
                  setFormat(x[0]);
                  setFmtMenu(false);
                }}
                style={{ paddingHorizontal: 14, paddingVertical: 10, flexDirection: 'row', alignItems: 'center' }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ color: C.text, fontWeight: '700', fontSize: 15 }}>{x[1]}</Text>
                  <Text style={{ color: C.muted, fontSize: 12 }}>{x[2]}</Text>
                </View>
                {format === x[0] ? <Ionicons name="checkmark" size={20} color={C.accent} /> : null}
              </TouchableOpacity>
            ))}
          </View>
        </View>
      ) : null}

      {sheet}

      {exportOpen ? (
        <ExportScreen
          insets={insets}
          dur={dur}
          stage={expStage}
          prog={prog}
          result={result}
          error={expError}
          format={format}
          setFormat={setFormat}
          name={exportName}
          setName={setExportName}
          meta={meta}
          setMeta={setMeta}
          cover={cover}
          coverMode={coverMode}
          setCoverMode={setCoverMode}
          coverBusy={coverBusy}
          onPickCover={pickCover}
          onRemoveCover={() => {
            setCover(null);
            setExpError('');
          }}
          onExport={doExport}
          onBack={() => !saving && setExportOpen(false)}
          onDone={() => {
            setExportOpen(false);
            setExpStage('form');
          }}
        />
      ) : null}

      {busy ? (
        <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ backgroundColor: '#2a2a2c', borderRadius: 16, padding: 22, alignItems: 'center' }}>
            <ActivityIndicator color={C.accent} size="large" />
            <Text style={{ color: C.text, marginTop: 12, fontWeight: '700' }}>{busy}</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}
