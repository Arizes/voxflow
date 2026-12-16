import React from 'react';
import { Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { C } from '../theme';
import type { DailyStat } from '../lib/types';
import { dayKey } from '../lib/store';

/** Forest-teal WPM semicircle gauge (matches the desktop Insights tile). */
export function WpmGauge({ wpm, max = 200, size = 220 }: { wpm: number; max?: number; size?: number }) {
  const stroke = 18;
  const r = (size - stroke) / 2;
  const cx = size / 2;
  const cy = size / 2;
  const frac = Math.max(0, Math.min(1, wpm / max));
  const arc = (f: number) => {
    const a = Math.PI * (1 - f);
    return `${cx + r * Math.cos(a)} ${cy - r * Math.sin(a)}`;
  };
  const start = arc(0);
  return (
    <View style={{ alignItems: 'center' }}>
      <Svg width={size} height={size / 2 + stroke / 2}>
        <Path d={`M ${start} A ${r} ${r} 0 0 1 ${arc(1)}`} stroke={C.track} strokeWidth={stroke} strokeLinecap="round" fill="none" />
        {frac > 0.001 ? <Path d={`M ${start} A ${r} ${r} 0 0 1 ${arc(frac)}`} stroke={C.mint} strokeWidth={stroke} strokeLinecap="round" fill="none" /> : null}
      </Svg>
      <View style={{ position: 'absolute', bottom: 0, alignItems: 'center' }}>
        <Text style={{ color: C.text, fontSize: 40, fontWeight: '700', letterSpacing: -1 }}>{Math.round(wpm)}</Text>
        <Text style={{ color: C.mint, fontSize: 12, fontWeight: '600', letterSpacing: 0.8 }}>WORDS / MIN</Text>
      </View>
    </View>
  );
}

const LEVELS = [C.cell, C.mint700, C.mint600, '#5fb5a8', C.mint];

/** GitHub-style activity heatmap: columns are weeks, rows are weekdays. */
export function Heatmap({ daily, weeks = 15 }: { daily: Record<string, DailyStat>; weeks?: number }) {
  const today = new Date();
  const end = new Date(today);
  end.setDate(today.getDate() + (6 - today.getDay()));
  const values = Object.values(daily).map((d) => d.words);
  const peak = Math.max(1, ...values);
  const cols = Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const date = new Date(end);
      date.setDate(end.getDate() - (weeks - 1 - w) * 7 - (6 - d));
      const future = date > today;
      const words = daily[dayKey(date)]?.words ?? 0;
      const lvl = words === 0 ? 0 : Math.min(4, 1 + Math.floor((words / peak) * 3.99));
      return { key: dayKey(date), future, lvl };
    }),
  );
  return (
    <View style={{ flexDirection: 'row', gap: 4, justifyContent: 'center' }}>
      {cols.map((col, i) => (
        <View key={i} style={{ gap: 4 }}>
          {col.map((c) => (
            <View key={c.key} style={{ width: 14, height: 14, borderRadius: 4, backgroundColor: c.future ? 'transparent' : LEVELS[c.lvl] }} />
          ))}
        </View>
      ))}
    </View>
  );
}

export function streak(daily: Record<string, DailyStat>) {
  let n = 0;
  const d = new Date();
  if (!daily[dayKey(d)]?.dictations) d.setDate(d.getDate() - 1); // today not started yet doesn't break the streak
  while (daily[dayKey(d)]?.dictations) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}
