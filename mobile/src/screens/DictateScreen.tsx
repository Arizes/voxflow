import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Platform, Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from 'expo-audio';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Badge, Button, Card, Label, Muted, Pills, Screen, Segmented, s as ui } from '../components/ui';
import { Waveform, meteringToLevel } from '../components/Waveform';
import { useStore } from '../lib/store';
import { dictate, RECORDING_OPTIONS } from '../lib/transcription';
import { STYLES, type Settings, type Style } from '../lib/types';
import { C } from '../theme';

type Phase = 'idle' | 'recording' | 'processing';
interface Result {
  id: string;
  raw: string;
  ai: string;
  text: string;
  meta: string;
}

const haptic = (style = Haptics.ImpactFeedbackStyle.Medium) => {
  if (Platform.OS !== 'web') void Haptics.impactAsync(style).catch(() => {});
};

const fmt = (ms: number) => {
  const sec = Math.floor(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
};

function needsSetup(st: Settings) {
  switch (st.asrProvider) {
    case 'groq':
      return !st.keys.groq;
    case 'openai':
      return !st.keys.openai;
    case 'deepgram':
      return !st.keys.deepgram;
    case 'custom':
      return !st.customBaseUrl;
    case 'server':
      return !st.serverUrl;
  }
}

export default function DictateScreen() {
  const { data, updateSettings, addDictation, updateHistory } = useStore();
  const st = data.settings;
  const recorder = useAudioRecorder(RECORDING_OPTIONS);
  const rs = useAudioRecorderState(recorder, 80);

  const [phase, setPhaseState] = useState<Phase>('idle');
  const phaseRef = useRef<Phase>('idle');
  const setPhase = (p: Phase) => ((phaseRef.current = p), setPhaseState(p));
  const [locked, setLockedState] = useState(false);
  const lockedRef = useRef(false);
  const setLocked = (v: boolean) => ((lockedRef.current = v), setLockedState(v));
  const pressAt = useRef(0);
  const startedAt = useRef(0);
  const starting = useRef<Promise<boolean> | null>(null);
  const [tick, setTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [view, setView] = useState<'polished' | 'raw'>('polished');
  const [copied, setCopied] = useState(false);
  const pulse = useRef(new Animated.Value(1)).current;

  // Timer + synthetic level fallback where metering isn't reported (e.g. some browsers).
  useEffect(() => {
    if (phase !== 'recording') return;
    const id = setInterval(() => setTick((t) => t + 1), 100);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1.06, duration: 650, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 650, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => {
      clearInterval(id);
      loop.stop();
      pulse.setValue(1);
    };
  }, [phase, pulse]);

  const level = rs.metering !== undefined ? meteringToLevel(rs.metering) : phase === 'recording' ? 0.35 + 0.45 * Math.abs(Math.sin(tick * 0.9)) : 0;
  const elapsed = phase === 'recording' ? Date.now() - startedAt.current : 0;

  const start = useCallback(async () => {
    setError(null);
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) throw new Error('Microphone permission is required to dictate.');
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      startedAt.current = Date.now();
      setPhase('recording');
      haptic();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase('idle');
      // Release the button, or a quick tap that failed to start would leave it locked for good.
      starting.current = null;
      setLocked(false);
      return false;
    }
  }, [recorder]);

  const stop = useCallback(async () => {
    const ok = await starting.current;
    starting.current = null;
    if (!ok || phaseRef.current !== 'recording') return;
    setLocked(false);
    const durationMs = Date.now() - startedAt.current;
    setPhase('processing');
    haptic(Haptics.ImpactFeedbackStyle.Light);
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
      const uri = recorder.uri;
      if (!uri) throw new Error('Recording failed: no audio file was produced.');
      if (durationMs < 500) throw new Error('Too short. Hold the button while you speak, or tap once for hands-free.');
      const live = data;
      const r = await dictate({ uri, durationMs }, live.settings, live.settings.style, live.dictionary, live.snippets);
      const h = addDictation({
        raw_text: r.rawText,
        polished_text: r.polishedText,
        style: live.settings.style,
        language: r.language,
        words_count: r.wordsCount,
        wpm: r.wpm,
        fixes_count: r.fixesCount,
        duration_ms: r.durationMs,
      });
      const by = r.provider === 'llm' ? `AI polished (${live.settings.polishModel})` : r.provider === 'none' ? 'Raw (no polishing)' : r.provider.startsWith('server') ? 'VoxFlow server' : 'Rule-based polish';
      setResult({ id: h.id, raw: r.rawText, ai: r.polishedText, text: r.polishedText, meta: `${by} · ${r.fixesCount} fixes · ${r.wpm} wpm${r.fallbackReason ? ` · ${r.fallbackReason}` : ''}` });
      setView('polished');
      haptic(Haptics.ImpactFeedbackStyle.Light);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPhase('idle');
    }
  }, [recorder, data, addDictation]);

  const onPressIn = () => {
    if (phaseRef.current === 'processing') return;
    if (phaseRef.current === 'recording' && lockedRef.current) return void stop();
    if (phaseRef.current === 'idle' && !starting.current) {
      pressAt.current = Date.now();
      starting.current = start();
    }
  };
  const onPressOut = () => {
    if (lockedRef.current || !starting.current) return;
    if (Date.now() - pressAt.current < 300) {
      setLocked(true); // quick tap → hands-free lock; tap again to stop
      haptic(Haptics.ImpactFeedbackStyle.Light);
    } else void stop();
  };

  const copy = async (text: string) => {
    await Clipboard.setStringAsync(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const shown = result ? (view === 'raw' ? result.raw : result.text) : '';
  const undone = result ? result.text === result.raw && result.ai !== result.raw : false;
  const recording = phase === 'recording';
  const hint = recording ? (locked ? 'Hands-free · tap to finish' : 'Release to finish') : phase === 'processing' ? 'Transcribing & polishing…' : 'Hold to talk · tap to lock hands-free';

  return (
    <Screen title="Dictate" subtitle="Speak naturally. VoxFlow cleans it up." right={<Badge>100% Free · Open Source</Badge>}>
      {needsSetup(st) ? (
        <Pressable onPress={() => router.push('/settings')}>
          <Card tone="forest" style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Ionicons name="key-outline" size={20} color={C.mint} />
            <View style={{ flex: 1 }}>
              <Text style={[ui.h2, { fontSize: 15 }]}>Connect a free transcription provider</Text>
              <Muted style={{ fontSize: 13 }}>One tap: Groq Free All-in-One in Settings.</Muted>
            </View>
            <Ionicons name="chevron-forward" size={18} color={C.mint} />
          </Card>
        </Pressable>
      ) : null}

      <Pills scroll options={STYLES} value={st.style} onChange={(v: Style) => updateSettings({ style: v })} />

      <Card style={{ alignItems: 'center', paddingVertical: 28, gap: 18 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, height: 48 }}>
          <Waveform level={level} active={recording} />
          <Text style={styles.timer}>{fmt(elapsed)}</Text>
        </View>
        <Animated.View style={{ transform: [{ scale: pulse }] }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={recording ? 'Stop dictation' : 'Hold to dictate'}
            onPressIn={onPressIn}
            onPressOut={onPressOut}
            disabled={phase === 'processing'}
            style={({ pressed }) => [styles.mic, recording && styles.micOn, pressed && { transform: [{ scale: 0.96 }] }]}
          >
            <View style={[styles.micInner, recording && { backgroundColor: C.mint }]}>
              <Ionicons name={phase === 'processing' ? 'hourglass-outline' : recording && locked ? 'stop' : 'mic'} size={44} color={recording ? C.forest : C.mint} />
            </View>
          </Pressable>
        </Animated.View>
        <View style={{ alignItems: 'center', gap: 6 }}>
          <Text style={{ color: recording ? C.mint : C.text, fontWeight: '600', fontSize: 15 }}>{hint}</Text>
          {locked ? (
            <View style={[ui.row, { gap: 6 }]}>
              <Ionicons name="lock-closed" size={12} color={C.mint} />
              <Muted style={{ fontSize: 12 }}>Locked</Muted>
            </View>
          ) : null}
        </View>
      </Card>

      {error ? (
        <Card style={{ backgroundColor: C.dangerBg, borderColor: 'rgba(255,143,133,0.2)', flexDirection: 'row', gap: 10 }}>
          <Ionicons name="alert-circle" size={18} color={C.danger} />
          <Text style={{ color: C.danger, flex: 1, fontSize: 14 }}>{error}</Text>
        </Card>
      ) : null}

      {result ? (
        <Card>
          <View style={[ui.row, { justifyContent: 'space-between' }]}>
            <Label>{view === 'raw' ? 'Raw transcript' : 'Polished text'}</Label>
            <View style={{ width: 170 }}>
              <Segmented
                options={[
                  { id: 'polished', label: 'Polished' },
                  { id: 'raw', label: 'Raw' },
                ]}
                value={view}
                onChange={setView}
              />
            </View>
          </View>
          <TextInput
            multiline
            editable={view === 'polished'}
            value={shown}
            onChangeText={(text) => setResult({ ...result, text })}
            onBlur={() => updateHistory(result.id, { polished_text: result.text })}
            style={styles.result}
            placeholderTextColor={C.faint}
          />
          <Muted style={{ fontSize: 12 }}>{result.meta}</Muted>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button compact kind="primary" icon={copied ? 'checkmark' : 'copy-outline'} label={copied ? 'Copied' : 'Copy'} onPress={() => copy(shown)} />
            <Button compact icon="share-outline" label="Share" onPress={() => Share.share({ message: shown }).catch(() => {})} />
            <Button
              compact
              kind="ghost"
              icon={undone ? 'refresh' : 'arrow-undo-outline'}
              label={undone ? 'Redo AI Edit' : 'Undo AI Edit'}
              disabled={result.ai === result.raw}
              onPress={() => {
                const text = undone ? result.ai : result.raw;
                setResult({ ...result, text });
                setView('polished');
                updateHistory(result.id, { polished_text: text });
              }}
            />
          </View>
        </Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  timer: { color: C.muted, fontSize: 15, fontVariant: ['tabular-nums'], minWidth: 44 },
  mic: { width: 148, height: 148, borderRadius: 74, padding: 10, backgroundColor: C.forest, borderWidth: 1, borderColor: 'rgba(142,214,203,0.25)' },
  micOn: { backgroundColor: C.track, borderColor: C.mint },
  micInner: { flex: 1, borderRadius: 64, alignItems: 'center', justifyContent: 'center', backgroundColor: C.forestHi, borderWidth: 1, borderColor: 'rgba(142,214,203,0.15)' },
  result: { color: C.text, fontSize: 17, lineHeight: 25, minHeight: 90, textAlignVertical: 'top', backgroundColor: C.well, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: C.border },
});
