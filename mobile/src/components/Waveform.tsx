import React, { useEffect, useRef } from 'react';
import { Animated, Easing, View } from 'react-native';
import { C } from '../theme';

const BARS = 7;
const SHAPE = [0.45, 0.7, 0.9, 1, 0.9, 0.7, 0.45];

/** 7-bar mint RMS waveform. `level` is 0..1 (from expo-audio metering); `active` idles the bars when false. */
export function Waveform({ level, active, height = 44, color = C.mint }: { level: number; active: boolean; height?: number; color?: string }) {
  const bars = useRef(Array.from({ length: BARS }, () => new Animated.Value(0.12))).current;
  const phase = useRef(0);

  useEffect(() => {
    phase.current += 1;
    const anims = bars.map((v, i) => {
      const jitter = 0.75 + 0.5 * Math.abs(Math.sin(phase.current * 1.7 + i * 1.3));
      const target = active ? Math.max(0.12, Math.min(1, level * SHAPE[i] * jitter)) : 0.12;
      return Animated.timing(v, { toValue: target, duration: 90, easing: Easing.out(Easing.quad), useNativeDriver: true });
    });
    Animated.parallel(anims).start();
  }, [level, active, bars]);

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, height }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {bars.map((v, i) => (
        <Animated.View key={i} style={{ width: 5, height, borderRadius: 3, backgroundColor: color, opacity: active ? 1 : 0.4, transform: [{ scaleY: v }] }} />
      ))}
    </View>
  );
}

/** Converts expo-audio metering (dBFS, about -160..0) to a perceptual 0..1 level. */
export function meteringToLevel(db: number | undefined) {
  if (db === undefined || !Number.isFinite(db)) return 0;
  return Math.max(0, Math.min(1, (db + 55) / 45));
}
