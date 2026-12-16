import React, { useState } from 'react';
import { Image, Linking, Pressable, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Badge, Button, Card, Field, Label, Muted, Pills, Screen, s as ui, type IconName } from '../components/ui';
import { useStore } from '../lib/store';
import { isConfigured, redirectUri, signInWithGitHub, signInWithGoogle, signOut } from '../lib/supabaseSync';
import { ASR_MODELS, POLISH_MODELS, testConnection } from '../lib/transcription';
import type { AsrProvider, PolishProvider, Settings } from '../lib/types';
import { C, mono } from '../theme';

interface Preset {
  id: string;
  title: string;
  sub: string;
  icon: IconName;
  patch: Partial<Settings>;
  match: (s: Settings) => boolean;
}

const PRESETS: Preset[] = [
  {
    id: 'groq',
    title: 'Groq Free All-in-One',
    sub: 'Whisper v3 Turbo + Qwen3 polish · free tier',
    icon: 'flash',
    patch: { asrProvider: 'groq', asrModel: 'whisper-large-v3-turbo', polishProvider: 'groq', polishModel: 'qwen/qwen3.8-27b' },
    match: (s) => s.asrProvider === 'groq',
  },
  {
    id: 'deepgram',
    title: 'Deepgram Nova-3',
    sub: '$200 free credit · keyterm boosting',
    icon: 'pulse',
    patch: { asrProvider: 'deepgram', asrModel: 'nova-3' },
    match: (s) => s.asrProvider === 'deepgram',
  },
  {
    id: 'openai',
    title: 'OpenAI',
    sub: 'gpt-transcribe + GPT polish',
    icon: 'sparkles',
    patch: { asrProvider: 'openai', asrModel: 'gpt-transcribe', polishProvider: 'openai', polishModel: 'gpt-4.1-mini' },
    match: (s) => s.asrProvider === 'openai',
  },
  {
    id: 'server',
    title: 'Self-Hosted VoxFlow Server',
    sub: 'Your Docker / Modal engine does everything',
    icon: 'server',
    patch: { asrProvider: 'server', asrModel: 'server default' },
    match: (s) => s.asrProvider === 'server',
  },
];

const ASR_OPTIONS: { id: AsrProvider; label: string }[] = [
  { id: 'groq', label: 'Groq' },
  { id: 'deepgram', label: 'Deepgram' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'custom', label: 'Custom' },
  { id: 'server', label: 'VoxFlow Server' },
];
const POLISH_OPTIONS: { id: PolishProvider; label: string }[] = [
  { id: 'groq', label: 'Groq' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'custom', label: 'Custom' },
  { id: 'deterministic', label: 'Rules only (offline)' },
];

function Section({ icon, title, right, children }: { icon: IconName; title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card>
      <View style={[ui.row, { justifyContent: 'space-between' }]}>
        <View style={[ui.row, { gap: 10 }]}>
          <View style={{ width: 30, height: 30, borderRadius: 10, backgroundColor: C.forest, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={icon} size={16} color={C.mint} />
          </View>
          <Text style={ui.h2}>{title}</Text>
        </View>
        {right}
      </View>
      {children}
    </Card>
  );
}

function ModelPicker({ label, models, value, onChange }: { label: string; models: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <View style={{ gap: 8 }}>
      <Label>{label}</Label>
      <Pills scroll options={models.map((m) => ({ id: m, label: m }))} value={value} onChange={onChange} />
      <Field value={value} onChangeText={onChange} placeholder="model id" style={{ fontFamily: mono, fontSize: 13 }} />
    </View>
  );
}

export default function SettingsScreen() {
  const { data, session, sync, updateSettings, syncNow } = useStore();
  const st = data.settings;
  const [busy, setBusy] = useState<'google' | 'test' | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const keys = (patch: Partial<Settings['keys']>) => updateSettings({ keys: { ...st.keys, ...patch } });
  const configured = isConfigured(st);
  const user = session?.user;
  const avatar = user?.user_metadata?.avatar_url as string | undefined;

  const run = async (kind: 'google' | 'test', fn: () => Promise<string | void>) => {
    setBusy(kind);
    setNote(null);
    try {
      const msg = await fn();
      if (msg) setNote({ ok: true, text: msg });
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  const keyField = (p: AsrProvider | PolishProvider) => {
    if (p === 'groq') return <Field key="groq" label="Groq API key" placeholder="gsk_…" secureTextEntry value={st.keys.groq} onChangeText={(v) => keys({ groq: v.trim() })} hint="Free at console.groq.com/keys" />;
    if (p === 'openai') return <Field key="openai" label="OpenAI API key" placeholder="sk-…" secureTextEntry value={st.keys.openai} onChangeText={(v) => keys({ openai: v.trim() })} />;
    if (p === 'deepgram') return <Field key="dg" label="Deepgram API key" placeholder="Deepgram key" secureTextEntry value={st.keys.deepgram} onChangeText={(v) => keys({ deepgram: v.trim() })} hint="$200 free credit at console.deepgram.com" />;
    if (p === 'custom')
      return (
        <View key="custom" style={{ gap: 12 }}>
          <Field label="OpenAI-compatible base URL" placeholder="https://host/v1" value={st.customBaseUrl} onChangeText={(v) => updateSettings({ customBaseUrl: v.trim() })} keyboardType="url" />
          <Field label="API key (optional)" secureTextEntry value={st.keys.custom} onChangeText={(v) => keys({ custom: v.trim() })} />
        </View>
      );
    return null;
  };
  const keyProviders = [...new Set<AsrProvider | PolishProvider>([st.asrProvider, ...(st.asrProvider === 'server' ? [] : [st.polishProvider])])];

  return (
    <Screen title="Settings" subtitle="Providers, sync and setup.">
      {/* ---------- Google Account Sync ---------- */}
      <Section icon="logo-google" title="Google Account Sync" right={session ? <Badge>Google Synced</Badge> : null}>
        {session && user ? (
          <>
            <View style={[ui.row, { gap: 12 }]}>
              {avatar ? (
                <Image source={{ uri: avatar }} style={{ width: 42, height: 42, borderRadius: 21 }} />
              ) : (
                <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: C.forest, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ color: C.mint, fontWeight: '700', fontSize: 17 }}>{(user.email ?? '?').slice(0, 1).toUpperCase()}</Text>
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text style={{ color: C.text, fontWeight: '600', fontSize: 15 }}>{(user.user_metadata?.full_name as string) ?? 'Signed in'}</Text>
                <Muted style={{ fontSize: 13 }}>{user.email}</Muted>
              </View>
            </View>
            <Muted style={{ fontSize: 13, color: sync.status === 'error' ? C.danger : C.muted }}>
              {sync.status === 'syncing' ? 'Syncing…' : sync.message ?? (data.lastSyncAt ? `Last synced ${new Date(data.lastSyncAt).toLocaleString()}` : 'Not synced yet')}
            </Muted>
            <View style={[ui.row, { justifyContent: 'space-between' }]}>
              <Text style={{ color: C.text, fontSize: 14 }}>Auto-sync after dictations & edits</Text>
              <Switch value={st.autoSync} onValueChange={(v) => updateSettings({ autoSync: v })} trackColor={{ true: C.track, false: C.cell }} thumbColor={st.autoSync ? C.mint : C.muted} />
            </View>
            <View style={[ui.row, { gap: 8 }]}>
              <Button kind="primary" icon="sync" label="Sync Now" loading={sync.status === 'syncing'} onPress={() => void syncNow()} style={{ flex: 1 }} />
              <Button kind="ghost" icon="log-out-outline" label="Sign Out" onPress={() => void signOut(st)} />
            </View>
          </>
        ) : (
          <>
            <Muted>
              Sync your dictionary, snippets, history and stats with VoxFlow Desktop — free, using your own Supabase project. Without it, everything stays on this device.
            </Muted>
            <Field label="Supabase project URL" placeholder="https://xyzcompany.supabase.co" value={st.supabaseUrl} onChangeText={(v) => updateSettings({ supabaseUrl: v.trim() })} keyboardType="url" />
            <Field label="Supabase anon key" placeholder="eyJhbGciOi…" value={st.supabaseAnonKey} onChangeText={(v) => updateSettings({ supabaseAnonKey: v.trim() })} secureTextEntry />
            <Button
              kind="primary"
              icon="logo-github"
              label="Continue with GitHub"
              disabled={!configured}
              loading={busy === 'google'}
              onPress={() => run('google', async () => void (await signInWithGitHub(st)))}
            />
            <Button
              kind="ghost"
              icon="logo-google"
              label="Continue with Google"
              disabled={!configured}
              loading={busy === 'google'}
              onPress={() => run('google', async () => void (await signInWithGoogle(st)))}
            />
            {configured ? (
              <Muted style={{ fontSize: 12 }}>
                Add this redirect URL in Supabase → Authentication → URL Configuration: <Text style={{ fontFamily: mono, color: C.mintHi }}>{redirectUri()}</Text>
              </Muted>
            ) : (
              <Muted style={{ fontSize: 12 }}>One-time setup: create a free Supabase project, run supabase/schema.sql, enable the Google provider, then paste the URL and anon key here.</Muted>
            )}
          </>
        )}
        <View style={[ui.row, { gap: 6 }]}>
          <Ionicons name="lock-closed-outline" size={12} color={C.faint} />
          <Muted style={{ fontSize: 12, flex: 1 }}>API keys and server tokens stay on this device and are never uploaded.</Muted>
        </View>
      </Section>

      {/* ---------- Providers ---------- */}
      <Section icon="cloud-outline" title="Cloud Server Quick Presets">
        <View style={{ gap: 8 }}>
          {PRESETS.map((p) => {
            const on = p.match(st);
            return (
              <Pressable key={p.id} onPress={() => updateSettings(p.patch)} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: on ? C.track : C.border, backgroundColor: on ? C.forest : C.well }, pressed && { opacity: 0.8 }]}>
                <Ionicons name={p.icon} size={18} color={on ? C.mint : C.muted} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: C.text, fontWeight: '600', fontSize: 15 }}>{p.title}</Text>
                  <Muted style={{ fontSize: 12 }}>{p.sub}</Muted>
                </View>
                {on ? <Ionicons name="checkmark-circle" size={20} color={C.mint} /> : null}
              </Pressable>
            );
          })}
        </View>
      </Section>

      <Section icon="mic-outline" title="Transcription">
        <Pills options={ASR_OPTIONS} value={st.asrProvider} onChange={(v) => updateSettings({ asrProvider: v, asrModel: ASR_MODELS[v][0] })} />
        {st.asrProvider === 'server' ? (
          <>
            <Field label="VoxFlow server URL" placeholder="https://voxflow.example.com" value={st.serverUrl} onChangeText={(v) => updateSettings({ serverUrl: v.trim() })} keyboardType="url" />
            <Field label="Bearer token (VOXFLOW_API_TOKEN, optional)" secureTextEntry value={st.serverToken} onChangeText={(v) => updateSettings({ serverToken: v.trim() })} hint="Audio goes to POST /transcribe/audio on your own server. Works on iOS and mobile web (WAV); Android should use a cloud provider." />
          </>
        ) : (
          <ModelPicker label="Model" models={ASR_MODELS[st.asrProvider]} value={st.asrModel} onChange={(v) => updateSettings({ asrModel: v })} />
        )}
      </Section>

      <Section icon="color-wand-outline" title="Polishing">
        <Muted style={{ fontSize: 13 }}>
          {st.asrProvider === 'server'
            ? 'Your server polishes. If an LLM below has a key, its config is forwarded to your server only.'
            : 'Built-in rules always run first (fillers, backtracking, dictionary, snippets). The LLM pass is kept only if it passes VoxFlow’s verification gates.'}
        </Muted>
        <Pills options={POLISH_OPTIONS} value={st.polishProvider} onChange={(v) => updateSettings({ polishProvider: v, polishModel: POLISH_MODELS[v][0] })} />
        {st.polishProvider !== 'deterministic' ? <ModelPicker label="Model" models={POLISH_MODELS[st.polishProvider]} value={st.polishModel} onChange={(v) => updateSettings({ polishModel: v })} /> : null}
      </Section>

      <Section icon="key-outline" title="API Keys">
        {keyProviders.map(keyField)}
        {keyProviders.every((p) => p === 'server' || p === 'deterministic') ? <Muted style={{ fontSize: 13 }}>No keys needed for this setup.</Muted> : null}
        <Button icon="pulse-outline" label="Test Connection" loading={busy === 'test'} onPress={() => run('test', () => testConnection(st))} />
      </Section>

      {note ? (
        <Card style={{ backgroundColor: note.ok ? C.forest : C.dangerBg, flexDirection: 'row', gap: 10 }}>
          <Ionicons name={note.ok ? 'checkmark-circle' : 'alert-circle'} size={18} color={note.ok ? C.mint : C.danger} />
          <Text style={{ color: note.ok ? C.mintHi : C.danger, flex: 1, fontSize: 14 }}>{note.text}</Text>
        </Card>
      ) : null}

      <Section icon="phone-portrait-outline" title="Run on your phone">
        <Muted style={{ fontSize: 13 }}>
          • iPhone / Android: install Expo Go, run <Text style={{ fontFamily: mono, color: C.mintHi }}>npx expo start</Text> on your computer and scan the QR code.{'\n'}• Browser / PWA: <Text style={{ fontFamily: mono, color: C.mintHi }}>npx expo start --web</Text>.{'\n'}• System-wide keyboard: a native iOS Keyboard Extension / Android IME needs a custom dev build with EAS (<Text style={{ fontFamily: mono, color: C.mintHi }}>npx eas-cli build --profile development</Text>). See mobile/README.md.
        </Muted>
        <Button kind="ghost" compact icon="open-outline" label="Expo Go" onPress={() => Linking.openURL('https://expo.dev/go')} style={{ alignSelf: 'flex-start' }} />
      </Section>
    </Screen>
  );
}
