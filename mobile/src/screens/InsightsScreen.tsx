import React, { useMemo } from 'react';
import { Pressable, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { Badge, Card, Empty, Label, Muted, Screen, s as ui } from '../components/ui';
import { Heatmap, WpmGauge, streak } from '../components/Charts';
import { useStore } from '../lib/store';
import { C } from '../theme';

const n = (v: number) => (v >= 10000 ? `${(v / 1000).toFixed(1)}k` : v.toLocaleString());

function Stat({ icon, label, value, sub }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; value: string; sub: string }) {
  return (
    <Card style={{ flex: 1, gap: 8 }}>
      <View style={[ui.row, { gap: 8 }]}>
        <Ionicons name={icon} size={15} color={C.mint} />
        <Label>{label}</Label>
      </View>
      <Text style={{ color: C.text, fontSize: 30, fontWeight: '700', letterSpacing: -0.8 }}>{value}</Text>
      <Muted style={{ fontSize: 12 }}>{sub}</Muted>
    </Card>
  );
}

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  if (m < 1440) return `${Math.round(m / 60)}h ago`;
  return new Date(iso).toLocaleDateString();
};

export default function InsightsScreen() {
  const { data, session } = useStore();
  const stats = useMemo(() => {
    const days = Object.values(data.daily);
    const words = days.reduce((a, d) => a + d.words, 0);
    const fixes = days.reduce((a, d) => a + d.fixes, 0);
    const dictations = days.reduce((a, d) => a + d.dictations, 0);
    const recent = data.history.filter((h) => h.wpm > 0).slice(0, 30);
    const wpm = recent.length ? recent.reduce((a, h) => a + h.wpm, 0) / recent.length : 0;
    const speechMs = days.reduce((a, d) => a + d.speech_ms, 0);
    // Typing ≈ 40 wpm baseline: minutes saved by speaking instead.
    const saved = Math.max(0, words / 40 - speechMs / 60000);
    return { words, fixes, dictations, wpm, streak: streak(data.daily), saved };
  }, [data.daily, data.history]);

  return (
    <Screen title="Insights" subtitle="Your voice, measured." right={session ? <Badge>Google Synced</Badge> : null}>
      <Card tone="forest" style={{ alignItems: 'center', paddingTop: 22 }}>
        <WpmGauge wpm={stats.wpm} />
        <Muted style={{ fontSize: 13, color: C.mintHi, opacity: 0.8 }}>Average over your last 30 dictations · ~{Math.round(stats.saved)} min saved vs typing</Muted>
      </Card>

      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Stat icon="flame-outline" label="Streak" value={`${stats.streak}`} sub={stats.streak === 1 ? 'day in a row' : 'days in a row'} />
        <Stat icon="chatbubble-ellipses-outline" label="Words" value={n(stats.words)} sub={`${stats.dictations} dictations`} />
      </View>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Stat icon="sparkles-outline" label="Fixes" value={n(stats.fixes)} sub="cleaned up by VoxFlow" />
        <Stat icon="speedometer-outline" label="Best WPM" value={`${Math.max(0, ...data.history.map((h) => h.wpm))}`} sub="single dictation" />
      </View>

      <Card>
        <View style={[ui.row, { justifyContent: 'space-between' }]}>
          <Label>Activity</Label>
          <Muted style={{ fontSize: 12 }}>last 15 weeks</Muted>
        </View>
        <Heatmap daily={data.daily} />
      </Card>

      <Label style={{ marginTop: 6 }}>Recent history</Label>
      {data.history.length === 0 ? (
        <Empty icon="time-outline" title="No dictations yet" body="Your history from this phone and VoxFlow Desktop shows up here once you sign in with Google." />
      ) : (
        data.history.slice(0, 25).map((h) => (
          <Pressable key={h.id} onLongPress={() => Clipboard.setStringAsync(h.polished_text)}>
            <Card style={{ gap: 8 }}>
              <Text style={{ color: C.text, fontSize: 15, lineHeight: 22 }} numberOfLines={4}>
                {h.polished_text}
              </Text>
              <View style={[ui.row, { gap: 8, flexWrap: 'wrap' }]}>
                <Ionicons name={h.platform.startsWith('mobile') ? 'phone-portrait-outline' : 'desktop-outline'} size={13} color={C.faint} />
                <Muted style={{ fontSize: 12 }}>
                  {ago(h.created_at)} · {h.words_count} words · {h.wpm} wpm · {h.fixes_count} fixes{h.app_name && !h.platform.startsWith('mobile') ? ` · ${h.app_name}` : ''}
                </Muted>
              </View>
            </Card>
          </Pressable>
        ))
      )}
      {data.history.length ? <Muted style={{ fontSize: 12, textAlign: 'center' }}>Long-press an entry to copy it.</Muted> : null}
    </Screen>
  );
}
