/**
 * Free Google account sync via Supabase (Auth + Postgres with RLS).
 *
 * Offline-first: everything lives in AsyncStorage; sync is a last-writer-wins
 * merge on `updated_at` (tombstones via `deleted`). When the Supabase URL /
 * anon key aren't configured the app simply runs local-only.
 * API keys and server tokens are never sent to Supabase.
 */
import 'react-native-url-polyfill/auto';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import * as WebBrowser from 'expo-web-browser';
import { makeRedirectUri } from 'expo-auth-session';
import type { AppData, DailyStat, DictEntry, HistoryItem, Settings, Snippet } from './types';

WebBrowser.maybeCompleteAuthSession();

let cached: { key: string; client: SupabaseClient } | null = null;

export function isConfigured(s: Pick<Settings, 'supabaseUrl' | 'supabaseAnonKey'>) {
  return /^https?:\/\/.+/.test(s.supabaseUrl.trim()) && s.supabaseAnonKey.trim().length > 20;
}

export function getClient(s: Pick<Settings, 'supabaseUrl' | 'supabaseAnonKey'>): SupabaseClient | null {
  if (!isConfigured(s)) return null;
  const key = `${s.supabaseUrl.trim()}|${s.supabaseAnonKey.trim()}`;
  if (cached?.key === key) return cached.client;
  const client = createClient(s.supabaseUrl.trim(), s.supabaseAnonKey.trim(), {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: Platform.OS === 'web',
      flowType: 'pkce',
    },
  });
  cached = { key, client };
  return client;
}

export function redirectUri() {
  return Platform.OS === 'web' ? (globalThis as any).location?.origin ?? 'http://localhost:8081' : makeRedirectUri({ scheme: 'voxflow', path: 'auth-callback' });
}

/** Sign in with GitHub or Google through Supabase OAuth (popup/redirect on web, auth session on native). */
export async function signInWithOAuth(s: Settings, provider: 'github' | 'google' = 'github'): Promise<Session | null> {
  const client = getClient(s);
  if (!client) throw new Error('Add your Supabase URL and anon key first.');
  const redirectTo = redirectUri();
  if (Platform.OS === 'web') {
    const { error } = await client.auth.signInWithOAuth({ provider, options: { redirectTo } });
    if (error) throw error;
    return null; // The page redirects; detectSessionInUrl completes sign-in on return.
  }
  const { data, error } = await client.auth.signInWithOAuth({ provider, options: { redirectTo, skipBrowserRedirect: true } });
  if (error) throw error;
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== 'success') return null;
  const url = new URL(result.url);
  const code = url.searchParams.get('code');
  if (code) {
    const { data: ex, error: exErr } = await client.auth.exchangeCodeForSession(code);
    if (exErr) throw exErr;
    return ex.session;
  }
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const access_token = hash.get('access_token');
  const refresh_token = hash.get('refresh_token');
  if (access_token && refresh_token) {
    const { data: set, error: setErr } = await client.auth.setSession({ access_token, refresh_token });
    if (setErr) throw setErr;
    return set.session;
  }
  throw new Error(url.searchParams.get('error_description') ?? 'Sign-in did not return a session.');
}

export const signInWithGoogle = (s: Settings) => signInWithOAuth(s, 'google');
export const signInWithGitHub = (s: Settings) => signInWithOAuth(s, 'github');

export async function signOut(s: Settings) {
  await getClient(s)?.auth.signOut();
}

// ---------- merge helpers (pure, reused when applying results to live state) ----------

const newer = (a?: string, b?: string) => new Date(a ?? 0).getTime() > new Date(b ?? 0).getTime();

export function mergeById<T extends { id: string; updated_at: string }>(local: T[], remote: T[]): T[] {
  const map = new Map(local.map((x) => [x.id, x]));
  for (const r of remote) {
    const l = map.get(r.id);
    if (!l || newer(r.updated_at, l.updated_at)) map.set(r.id, r);
  }
  return [...map.values()];
}

export function mergeHistory(local: HistoryItem[], remote: HistoryItem[]): HistoryItem[] {
  const map = new Map(local.map((x) => [x.id, x]));
  for (const r of remote) {
    const l = map.get(r.id);
    if (l && !l.synced) continue; // local edit pending upload wins
    map.set(r.id, { ...l, ...r, synced: true });
  }
  return [...map.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 500);
}

/** Daily stats are written by several devices; take the field-wise max so no device's counts are lost to a stale overwrite. */
export function mergeDaily(local: Record<string, DailyStat>, remote: DailyStat[]): Record<string, DailyStat> {
  const out = { ...local };
  for (const r of remote) {
    const l = out[r.day];
    out[r.day] = l
      ? {
          day: r.day,
          words: Math.max(l.words, r.words),
          dictations: Math.max(l.dictations, r.dictations),
          fixes: Math.max(l.fixes, r.fixes),
          speech_ms: Math.max(l.speech_ms, r.speech_ms),
          updated_at: newer(l.updated_at, r.updated_at) ? l.updated_at : r.updated_at,
        }
      : r;
  }
  return out;
}

/** Non-secret preferences that roam between devices. */
function syncedPrefs(s: Settings) {
  return {
    style_rules: { default_style: s.style },
    settings_sync: { asr_provider: s.asrProvider, asr_model: s.asrModel, polish_provider: s.polishProvider, polish_model: s.polishModel },
  };
}

export interface SyncResult {
  dictionary: DictEntry[];
  snippets: Snippet[];
  history: HistoryItem[];
  daily: Record<string, DailyStat>;
  settingsPatch: Partial<Settings> | null;
  syncedHistoryIds: string[];
  /** deleted on another device; the server row is kept as an empty marker */
  deletedHistoryIds: string[];
  at: string;
}

/** Bidirectional sync of all five tables. */
export async function syncNow(data: AppData): Promise<SyncResult> {
  const client = getClient(data.settings);
  if (!client) throw new Error('Supabase is not configured.');
  const { data: auth } = await client.auth.getUser();
  const user = auth.user;
  if (!user) throw new Error('Sign in with Google to sync.');
  const uid = user.id;
  const fail = (label: string, e: { message: string } | null) => {
    if (e) throw new Error(`${label}: ${e.message}`);
  };

  // Pull.
  const [dRes, sRes, hRes, pRes, dsRes] = await Promise.all([
    client.from('voxflow_dictionary').select('*'),
    client.from('voxflow_snippets').select('*'),
    client.from('voxflow_history').select('*').order('created_at', { ascending: false }).limit(300),
    client.from('voxflow_preferences').select('*').maybeSingle(),
    client.from('voxflow_daily_stats').select('*').gte('day', new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10)),
  ]);
  fail('Dictionary', dRes.error);
  fail('Snippets', sRes.error);
  fail('History', hRes.error);
  fail('Preferences', pRes.error);
  fail('Daily stats', dsRes.error);

  const remoteDict: DictEntry[] = (dRes.data ?? []).map((r: any) => ({
    id: r.id,
    word: r.word,
    misheard_as: r.misheard_as ?? [],
    auto_learned: !!r.auto_learned,
    updated_at: r.updated_at,
    deleted: !!r.deleted,
  }));
  const remoteSnip: Snippet[] = (sRes.data ?? []).map((r: any) => ({ id: r.id, trigger: r.trigger, expansion: r.expansion, updated_at: r.updated_at, deleted: !!r.deleted }));
  const histRows: HistoryItem[] = (hRes.data ?? []).map(({ user_id, ...r }: any) => r);
  const deletedHist = new Set(histRows.filter((r) => r.platform === 'deleted').map((r) => r.id));
  const remoteHist = histRows.filter((r) => !deletedHist.has(r.id));
  const remoteDaily: DailyStat[] = (dsRes.data ?? []).map(({ user_id, ...r }: any) => r);

  const dictionary = mergeById(data.dictionary, remoteDict);
  const snippets = mergeById(data.snippets, remoteSnip);
  const daily = mergeDaily(data.daily, remoteDaily);

  // Push rows where the local copy is new or newer.
  const remoteDictById = new Map(remoteDict.map((r) => [r.id, r]));
  const dictPush = dictionary.filter((l) => !remoteDictById.has(l.id) || newer(l.updated_at, remoteDictById.get(l.id)!.updated_at));
  const remoteSnipById = new Map(remoteSnip.map((r) => [r.id, r]));
  const snipPush = snippets.filter((l) => !remoteSnipById.has(l.id) || newer(l.updated_at, remoteSnipById.get(l.id)!.updated_at));
  const histPush = data.history.filter((h) => !h.synced && !deletedHist.has(h.id));
  const remoteDailyByDay = new Map(remoteDaily.map((r) => [r.day, r]));
  const dailyPush = Object.values(daily).filter((d) => {
    const r = remoteDailyByDay.get(d.day);
    return !r || r.words !== d.words || r.dictations !== d.dictations || r.fixes !== d.fixes || r.speech_ms !== d.speech_ms;
  });

  const ops: PromiseLike<{ error: { message: string } | null }>[] = [];
  if (dictPush.length) ops.push(client.from('voxflow_dictionary').upsert(dictPush.map((d) => ({ ...d, user_id: uid }))));
  if (snipPush.length) ops.push(client.from('voxflow_snippets').upsert(snipPush.map((d) => ({ ...d, user_id: uid }))));
  if (histPush.length) ops.push(client.from('voxflow_history').upsert(histPush.map(({ synced, ...h }) => ({ ...h, user_id: uid }))));
  if (dailyPush.length) ops.push(client.from('voxflow_daily_stats').upsert(dailyPush.map((d) => ({ ...d, user_id: uid }))));

  // Preferences: last writer wins.
  let settingsPatch: Partial<Settings> | null = null;
  const remotePrefs = pRes.data as any;
  if (remotePrefs && newer(remotePrefs.updated_at, data.settings.prefsUpdatedAt)) {
    const ss = remotePrefs.settings_sync ?? {};
    settingsPatch = {
      prefsUpdatedAt: remotePrefs.updated_at,
      ...(remotePrefs.style_rules?.default_style ? { style: remotePrefs.style_rules.default_style } : {}),
      ...(ss.asr_provider ? { asrProvider: ss.asr_provider, asrModel: ss.asr_model ?? data.settings.asrModel } : {}),
      ...(ss.polish_provider ? { polishProvider: ss.polish_provider, polishModel: ss.polish_model ?? data.settings.polishModel } : {}),
    };
  } else if (!remotePrefs || newer(data.settings.prefsUpdatedAt, remotePrefs.updated_at)) {
    ops.push(client.from('voxflow_preferences').upsert({ user_id: uid, ...syncedPrefs(data.settings), updated_at: data.settings.prefsUpdatedAt }));
  }

  for (const r of await Promise.all(ops)) fail('Upload', r.error);

  return {
    dictionary,
    snippets,
    history: mergeHistory(data.history, remoteHist),
    daily,
    settingsPatch,
    syncedHistoryIds: histPush.map((h) => h.id),
    deletedHistoryIds: [...deletedHist],
    at: new Date().toISOString(),
  };
}
