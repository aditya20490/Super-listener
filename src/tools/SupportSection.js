// The "Support" block of the main Settings screen: Share crash report, Clear crash reports, Report a problem.
// install-legal.js puts <SupportSection /> into the player's SettingsScreen.js, at the very bottom, just above "About & Legal".
// It looks like the other Settings rows. Nothing is sent anywhere by itself:
//  - Share crash report: opens the phone's share sheet, the person picks where it goes.
//  - Report a problem: opens a new email to SUPPORT_EMAIL in the phone's email app (Gmail if that is the main one).
import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, Share, Linking, Alert, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme';
import { BUILD } from './buildInfo';
import * as Crash from './crashLog';

export const SUPPORT_EMAIL = 'com.music.plus@gmail.com';

function Row({ t, icon, tint, title, value, onPress, chevron, last, disabled }) {
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 58, paddingVertical: 10, paddingLeft: 16, paddingRight: 14, opacity: disabled ? 0.4 : 1 }}>
      <View style={{ width: 32, height: 32, borderRadius: 9, backgroundColor: tint, alignItems: 'center', justifyContent: 'center', marginRight: 14 }}>
        <Ionicons name={icon} size={19} color="#FFFFFF" />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>
          {title}
        </Text>
      </View>
      {value !== undefined ? (
        <Text style={{ color: t.muted, fontSize: 14.5, fontWeight: '600', marginLeft: 8 }} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      {chevron ? <Ionicons name="chevron-forward" size={18} color={t.muted} style={{ marginLeft: 6 }} /> : null}
    </View>
  );
  const sep = !last ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: t.track, marginLeft: 62 }} /> : null;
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

export default function SupportSection() {
  const { t } = useTheme();
  const [total, setTotal] = useState(0);

  useEffect(() => {
    let alive = true;
    Crash.summary()
      .then((r) => {
        if (alive) setTotal(r && r.total ? r.total : 0);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const shareCrash = async () => {
    try {
      const report = await Crash.getReport();
      await Share.share({ message: report, title: 'Music Plus crash report' });
    } catch (e) {}
  };

  const clearCrash = async () => {
    try {
      await Crash.clearAll();
    } catch (e) {}
    setTotal(0);
  };

  const reportProblem = () => {
    const subject = 'Music Plus problem (build ' + (BUILD || 'dev') + ')';
    const body = 'What went wrong:\n\n\n\nMusic Plus build: ' + (BUILD || 'dev');
    const url = 'mailto:' + SUPPORT_EMAIL + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
    Linking.openURL(url).catch(() => {
      Alert.alert('No email app found', 'Please send your message to ' + SUPPORT_EMAIL);
    });
  };

  return (
    <View>
      <Text
        style={{
          color: t.muted,
          fontSize: 12.5,
          fontWeight: '700',
          letterSpacing: 0.9,
          textTransform: 'uppercase',
          marginTop: 26,
          marginBottom: 8,
          marginLeft: 22,
        }}
      >
        Support
      </Text>
      <View style={{ marginHorizontal: 16, borderRadius: 18, backgroundColor: t.card, overflow: 'hidden' }}>
        <Row t={t} icon="bug" tint="#F87171" title="Share crash report" value={total ? String(total) : 'None'} disabled={!total} onPress={shareCrash} />
        <Row t={t} icon="trash" tint="#8E8E93" title="Clear crash reports" disabled={!total} onPress={clearCrash} />
        <Row t={t} icon="chatbubble" tint="#0A84FF" title="Report a problem" chevron onPress={reportProblem} last />
      </View>
    </View>
  );
}
