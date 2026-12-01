// A thin progress bar for the Music Finder download (used in the Home Screen song rows and in the Music Finder Download card).
// pct 0 to 100 fills the bar. A negative pct means "working, size not known yet": a small piece slides across.
import React, { useEffect, useRef, useState } from 'react';
import { View, Animated, Easing } from 'react-native';

export default function DownloadBar({ t, pct, height }) {
  const h = height || 4;
  const [w, setW] = useState(0);
  const slide = useRef(new Animated.Value(0)).current;
  const indeterminate = !(pct >= 0);

  useEffect(() => {
    if (!indeterminate || !w) return undefined;
    slide.setValue(0);
    const loop = Animated.loop(Animated.timing(slide, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [indeterminate, w]);

  const seg = w * 0.4;
  const fill = Math.max(0, Math.min(100, pct || 0));
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: h, borderRadius: h / 2, backgroundColor: t.track, overflow: 'hidden' }}>
      {indeterminate ? (
        w > 0 ? (
          <Animated.View
            style={{
              width: seg,
              height: h,
              borderRadius: h / 2,
              backgroundColor: t.accent,
              transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [-seg, w] }) }],
            }}
          />
        ) : null
      ) : (
        <View style={{ width: fill + '%', height: h, borderRadius: h / 2, backgroundColor: t.accent }} />
      )}
    </View>
  );
}
