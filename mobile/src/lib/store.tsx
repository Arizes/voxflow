/** Offline-first app state persisted to AsyncStorage, with debounced auto-sync when signed in. */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import type { Session } from '@supabase/supabase-js';
import { DEFAULT_SETTINGS, EMPTY_DATA, type AppData, type DictEntry, type HistoryItem, type Settings, type Snippet } from './types';
import { getClient, mergeById, mergeDaily, mergeHistory, syncNow } from './supabaseSync';

const KEY = 'voxflow.mobile.v1';
const now = () => new Date().toISOString();
export const uuid = () => Crypto.randomUUID();
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const PREF_FIELDS: (keyof Settings)[] = ['style', 'asrProvider', 'asrModel', 'polishProvider', 'polishModel'];

type SyncState = { status: 'idle' | 'syncing' | 'error' | 'ok'; message?: string };

interface Store {
  ready: boolean;
  data: AppData;
  session: Session | null;
  sync: SyncState;
  updateSettings: (patch: Partial<Settings>) => void;
  saveWord: (entry: Partial<DictEntry> & { word: string }) => void;
  deleteWord: (id: string) => void;
  saveSnippet: (s: Partial<Snippet> & { trigger: string; expansion: string }) => void;
  deleteSnippet: (id: string) => void;
  addDictation: (item: Omit<HistoryItem, 'id' | 'created_at' | 'platform' | 'app_name' | 'category'>) => HistoryItem;
  updateHistory: (id: string, patch: Partial<HistoryItem>) => void;
  syncNow: () => Promise<void>;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<AppData>(EMPTY_DATA);
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [sync, setSync] = useState<SyncState>({ status: 'idle' });
  const dataRef = useRef(data);
  dataRef.current = data;
  const dirtyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncing = useRef(false);
  const syncAgain = useRef(false);

  // Load.
  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => {
        if (!raw) return;
        const saved = JSON.parse(raw) as Partial<AppData>;
        setData({
          ...EMPTY_DATA,
          ...saved,
          settings: { ...DEFAULT_SETTINGS, ...saved.settings, keys: { ...DEFAULT_SETTINGS.keys, ...saved.settings?.keys } },
        });
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  // Persist (debounced).
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => AsyncStorage.setItem(KEY, JSON.stringify(data)).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [data, ready]);

  // Track the Supabase session for the configured project.
  const { supabaseUrl, supabaseAnonKey } = data.settings;
  useEffect(() => {
    const client = ready ? getClient({ supabaseUrl, supabaseAnonKey }) : null;
    if (!client) return setSession(null);
    client.auth.getSession().then(({ data: d }) => setSession(d.session));
    const { data: sub } = client.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, [ready, supabaseUrl, supabaseAnonKey]);

  const runSync = useCallback(async () => {
    if (syncing.current) {
      syncAgain.current = true; // edits made during a sync still need uploading
      return;
    }
    syncing.current = true;
    syncAgain.current = false;
    setSync({ status: 'syncing' });
    try {
      const r = await syncNow(dataRef.current);
      const synced = new Set(r.syncedHistoryIds);
      const deleted = new Set(r.deletedHistoryIds);
      setData((cur) => ({
        ...cur,
        dictionary: mergeById(cur.dictionary, r.dictionary),
        snippets: mergeById(cur.snippets, r.snippets),
        history: mergeHistory(
          cur.history.filter((h) => !deleted.has(h.id)).map((h) => (synced.has(h.id) ? { ...h, synced: true } : h)),
          r.history.filter((h) => h.synced && !deleted.has(h.id)),
        ),
        daily: mergeDaily(cur.daily, Object.values(r.daily)),
        settings: r.settingsPatch ? { ...cur.settings, ...r.settingsPatch } : cur.settings,
        lastSyncAt: r.at,
      }));
      setSync({ status: 'ok', message: `Synced ${new Date(r.at).toLocaleTimeString()}` });
    } catch (e) {
      setSync({ status: 'error', message: e instanceof Error ? e.message : String(e) });
    } finally {
      syncing.current = false;
      if (syncAgain.current) dirtyTimer.current = setTimeout(() => void runSync(), 500);
    }
  }, []);

  // Initial sync after sign-in.
  useEffect(() => {
    if (session) void runSync();
  }, [session?.user.id, runSync]);

  const markDirty = useCallback(() => {
    if (!session || !dataRef.current.settings.autoSync) return;
    if (dirtyTimer.current) clearTimeout(dirtyTimer.current);
    dirtyTimer.current = setTimeout(() => void runSync(), 2000);
  }, [session, runSync]);

  const store = useMemo<Store>(
    () => ({
      ready,
      data,
      session,
      sync,
      updateSettings: (patch) => {
        setData((cur) => {
          const prefsChanged = PREF_FIELDS.some((k) => k in patch && patch[k] !== cur.settings[k]);
          return { ...cur, settings: { ...cur.settings, ...patch, ...(prefsChanged ? { prefsUpdatedAt: now() } : {}) } };
        });
        if (PREF_FIELDS.some((k) => k in patch)) markDirty();
      },
      saveWord: (entry) => {
        setData((cur) => {
          const existing = entry.id ? cur.dictionary.find((d) => d.id === entry.id) : undefined;
          const next: DictEntry = {
            id: entry.id ?? uuid(),
            word: entry.word.trim(),
            misheard_as: entry.misheard_as ?? existing?.misheard_as ?? [],
            auto_learned: entry.auto_learned ?? existing?.auto_learned ?? false,
            deleted: false,
            updated_at: now(),
          };
          return { ...cur, dictionary: existing ? cur.dictionary.map((d) => (d.id === next.id ? next : d)) : [next, ...cur.dictionary] };
        });
        markDirty();
      },
      deleteWord: (id) => {
        setData((cur) => ({ ...cur, dictionary: cur.dictionary.map((d) => (d.id === id ? { ...d, deleted: true, updated_at: now() } : d)) }));
        markDirty();
      },
      saveSnippet: (s) => {
        setData((cur) => {
          const exists = !!s.id && cur.snippets.some((x) => x.id === s.id);
          const next: Snippet = { id: s.id ?? uuid(), trigger: s.trigger.trim(), expansion: s.expansion, deleted: false, updated_at: now() };
          return { ...cur, snippets: exists ? cur.snippets.map((x) => (x.id === next.id ? next : x)) : [next, ...cur.snippets] };
        });
        markDirty();
      },
      deleteSnippet: (id) => {
        setData((cur) => ({ ...cur, snippets: cur.snippets.map((x) => (x.id === id ? { ...x, deleted: true, updated_at: now() } : x)) }));
        markDirty();
      },
      addDictation: (item) => {
        const h: HistoryItem = {
          ...item,
          id: uuid(),
          created_at: now(),
          platform: `mobile-${Platform.OS}`,
          app_name: 'VoxFlow Mobile',
          category: item.style === 'code' ? 'code' : 'other',
          synced: false,
        };
        setData((cur) => {
          const day = dayKey();
          const d = cur.daily[day] ?? { day, words: 0, dictations: 0, fixes: 0, speech_ms: 0, updated_at: now() };
          return {
            ...cur,
            history: [h, ...cur.history].slice(0, 500),
            daily: {
              ...cur.daily,
              [day]: { day, words: d.words + h.words_count, dictations: d.dictations + 1, fixes: d.fixes + h.fixes_count, speech_ms: d.speech_ms + h.duration_ms, updated_at: now() },
            },
          };
        });
        markDirty();
        return h;
      },
      updateHistory: (id, patch) => {
        setData((cur) => ({ ...cur, history: cur.history.map((h) => (h.id === id ? { ...h, ...patch, synced: false } : h)) }));
        markDirty();
      },
      syncNow: runSync,
    }),
    [ready, data, session, sync, markDirty, runSync],
  );

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore must be used inside StoreProvider');
  return s;
}
