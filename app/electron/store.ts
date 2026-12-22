import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type {
  AsrBackendId,
  AppCategory,
  AppData,
  DeepPartial,
  DictionaryEntry,
  HistoryEntry,
  Insights,
  Settings,
  Snippet,
  StatsAggregate,
  StyleRules,
  TransformPreset,
} from '../shared/types';

const DATA_VERSION = 2;

const ASR_BACKENDS: readonly AsrBackendId[] = [
  'parakeet-ultra',
  'parakeet-v3',
  'parakeet-v2',
  'cohere-transcribe-nano',
  'cohere-transcribe',
  'qwen3-asr-0.6b',
  'qwen3-asr-1.7b',
  'whisper-turbo',
  'whisper-small',
  'deepgram',
  'cloud',
];
const MAX_HISTORY = 2000;
const TYPING_WPM = 45;

const isMac = process.platform === 'darwin';

export const BUILTIN_TRANSFORMS: TransformPreset[] = [
  {
    id: 'polish',
    name: 'Polish',
    instruction: 'Fix grammar, punctuation and flow. Keep the meaning, tone and length the same.',
    builtin: true,
  },
  {
    id: 'concise',
    name: 'Concise',
    instruction: 'Make this shorter and tighter without losing any facts, names, numbers or requests.',
    builtin: true,
  },
  {
    id: 'bullets',
    name: 'Bullet Points',
    instruction: 'Rewrite as a clean bulleted list. One idea per bullet. No preamble.',
    builtin: true,
  },
  {
    id: 'prompt-engineer',
    name: 'Prompt Engineer',
    instruction:
      'Rewrite this as a clear, well-structured prompt for an AI assistant: state the goal, context, constraints and the expected output format.',
    builtin: true,
  },
  {
    id: 'translate-en',
    name: 'Translate to English',
    instruction: 'Translate into natural, fluent English. Preserve names, numbers, URLs and formatting.',
    builtin: true,
  },
];

export function defaultSettings(): Settings {
  return {
    hotkeys: {
      pushToTalk: 'Ctrl+Space',
      commandMode: 'Ctrl+Shift+Space',
      pasteLast: isMac ? 'Ctrl+Cmd+V' : 'Alt+Shift+Z',
      cancel: 'Escape',
      holdThresholdMs: 500,
      doubleTapWindowMs: 500,
    },
    remoteServer: { enabled: false, url: '', apiToken: '' },
    sync: { enabled: false, supabaseUrl: '', supabaseAnonKey: '', autoSync: true, lastSyncedAt: null, userEmail: null },
    microphoneId: null,
    language: 'auto',
    asr: {
      backend: 'parakeet-ultra',
      cloud_base_url: 'https://api.groq.com/openai/v1',
      cloud_api_key: '',
      cloud_model: 'whisper-large-v3-turbo',
    },
    polishing: {
      enabled: true,
      provider: 'deterministic',
      base_url: 'http://127.0.0.1:11434',
      api_key: '',
      model: 'qwen3:1.7b',
      timeout_ms: 1500,
    },
    whisperMode: false,
    soundsEnabled: true,
    showPill: true,
    closeToTray: true,
    launchAtLogin: false,
    historyRetentionDays: 30,
    restoreClipboard: true,
    clipboardRestoreDelayMs: 450,
    onboardingDone: false,
  };
}

function defaultStyleRules(): StyleRules {
  return {
    categories: {
      email: 'formal',
      work_messaging: 'casual',
      personal_messaging: 'very_casual',
      code: 'code',
      ai_terminal: 'raw',
      other: 'formal',
    },
    appOverrides: [
      { id: 'wt', match: 'WindowsTerminal', pasteChord: 'Ctrl+Shift+V' },
    ],
  };
}

function emptyStats(): StatsAggregate {
  return {
    totalWords: 0,
    totalDictations: 0,
    totalDurationMs: 0,
    totalFixes: 0,
    wpmWeightedSum: 0,
    daily: {},
    categories: {},
    firstUsedAt: null,
  };
}

function defaultData(): AppData {
  return {
    version: DATA_VERSION,
    history: [],
    dictionary: [
      { id: randomUUID(), word: 'VoxFlow', misheard_as: ['box flow', 'fox flow', 'vox flow'], created_at: Date.now() },
      { id: randomUUID(), word: 'kubectl', misheard_as: ['cube control', 'cube cuddle', 'kube control'], created_at: Date.now() },
    ],
    snippets: [
      { id: randomUUID(), trigger: 'my calendar', expansion: 'https://cal.com/your-name/30min', created_at: Date.now() },
    ],
    styleRules: defaultStyleRules(),
    transforms: BUILTIN_TRANSFORMS.map((t) => ({ ...t })),
    settings: defaultSettings(),
    stats: emptyStats(),
  };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Recursively fills missing keys from `defaults`; arrays/primitives from `value` win when type-compatible. */
function mergeDefaults<T>(defaults: T, value: unknown): T {
  if (!isPlainObject(defaults)) {
    if (value === undefined) return defaults;
    if (Array.isArray(defaults)) return (Array.isArray(value) ? value : defaults) as T;
    if (defaults === null) return value as T;
    return (typeof value === typeof defaults ? value : defaults) as T;
  }
  if (!isPlainObject(value)) return defaults;
  const out: Record<string, unknown> = { ...value };
  for (const [k, dv] of Object.entries(defaults)) out[k] = mergeDefaults(dv, value[k]);
  return out as T;
}

function deepAssign<T>(target: T, patch: unknown): T {
  if (!isPlainObject(patch) || !isPlainObject(target)) return (patch === undefined ? target : patch) as T;
  const out: Record<string, unknown> = { ...(target as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? deepAssign(out[k], v) : v;
  }
  return out as T;
}

const dayKey = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export class DataStore extends EventEmitter {
  private data: AppData;
  private readonly file: string;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor() {
    super();
    this.file = path.join(app.getPath('userData'), 'voxflow-data.json');
    this.data = this.load();
    this.applyRetention();
  }

  get path() {
    return this.file;
  }

  private load(): AppData {
    const defaults = defaultData();
    for (const candidate of [this.file, `${this.file}.bak`]) {
      try {
        if (!fs.existsSync(candidate)) continue;
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as unknown;
        const merged = mergeDefaults(defaults, parsed);
        // make sure builtin transforms always exist
        for (const b of BUILTIN_TRANSFORMS) {
          if (!merged.transforms.some((t) => t.id === b.id)) merged.transforms.unshift({ ...b });
        }
        // v1 -> v2: the old default (Parakeet TDT v3) becomes Parakeet Ultra; unknown ids reset.
        const prevVersion = isPlainObject(parsed) && typeof parsed.version === 'number' ? parsed.version : 1;
        const backend = merged.settings.asr.backend;
        if (!ASR_BACKENDS.includes(backend) || (prevVersion < 2 && backend === 'parakeet-v3')) {
          merged.settings.asr.backend = defaults.settings.asr.backend;
        }
        merged.version = DATA_VERSION;
        return merged;
      } catch (err) {
        console.error(`[store] failed to read ${candidate}:`, err);
      }
    }
    return defaults;
  }

  /** Atomic write: write temp file, fsync, keep a .bak, then rename over the real file. */
  flush() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      const fd = fs.openSync(tmp, 'w');
      fs.writeSync(fd, JSON.stringify(this.data));
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      if (fs.existsSync(this.file)) {
        try {
          fs.copyFileSync(this.file, `${this.file}.bak`);
        } catch {
          /* best effort */
        }
      }
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('[store] save failed:', err);
    }
  }

  applySync(data: AppData) {
    this.data = data;
    this.applyRetention();
    this.commit();
  }

  private commit() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), 250);
    this.emit('changed', this.data);
    return this.data;
  }

  get(): AppData {
    return this.data;
  }

  get settings(): Settings {
    return this.data.settings;
  }

  updateSettings(patch: DeepPartial<Settings>) {
    this.data.settings = mergeDefaults(defaultSettings(), deepAssign(this.data.settings, patch));
    if (patch.historyRetentionDays !== undefined) this.applyRetention();
    return this.commit();
  }

  // ----- history -----
  addHistory(entry: Omit<HistoryEntry, 'id' | 'timestamp' | 'undone'>): HistoryEntry {
    const full: HistoryEntry = { ...entry, id: randomUUID(), timestamp: Date.now(), undone: false };
    this.recordStats(full);
    if (this.data.settings.historyRetentionDays !== -1) {
      this.data.history.unshift(full);
      if (this.data.history.length > MAX_HISTORY) this.data.history.length = MAX_HISTORY;
    }
    this.commit();
    return full;
  }

  setHistoryUndone(id: string, undone: boolean) {
    const h = this.data.history.find((x) => x.id === id);
    if (h) h.undone = undone;
    return this.commit();
  }

  removeHistory(id: string) {
    this.forgetHistory([id]);
    this.data.history = this.data.history.filter((h) => h.id !== id);
    return this.commit();
  }

  clearHistory() {
    this.forgetHistory(this.data.history.map((h) => h.id));
    this.data.history = [];
    return this.commit();
  }

  /** The clock marks deletions that sync should also apply to the cloud copy. */
  private forgetHistory(ids: string[]) {
    const meta = this.data.syncMeta;
    if (!meta) return;
    for (const id of ids) {
      meta.removed['history:' + id] = true;
      meta.clocks['history:' + id] = new Date().toISOString();
    }
  }

  applyRetention() {
    const days = this.data.settings.historyRetentionDays;
    if (days === -1) this.data.history = [];
    else if (days > 0) {
      const cutoff = Date.now() - days * 86_400_000;
      this.data.history = this.data.history.filter((h) => h.timestamp >= cutoff);
    }
  }

  // ----- dictionary -----
  upsertDictionary(entry: DictionaryEntry) {
    const clean: DictionaryEntry = {
      ...entry,
      id: entry.id || randomUUID(),
      word: entry.word.trim(),
      misheard_as: [...new Set(entry.misheard_as.map((m) => m.trim()).filter(Boolean))],
      created_at: entry.created_at ?? Date.now(),
    };
    if (!clean.word) return this.data;
    const idx = this.data.dictionary.findIndex((d) => d.id === clean.id);
    if (idx >= 0) this.data.dictionary[idx] = clean;
    else this.data.dictionary.unshift(clean);
    return this.commit();
  }

  removeDictionary(id: string) {
    this.data.dictionary = this.data.dictionary.filter((d) => d.id !== id);
    return this.commit();
  }

  replaceDictionary(entries: DictionaryEntry[]) {
    this.data.dictionary = entries
      .filter((e) => e.word?.trim())
      .map((e) => ({ ...e, id: e.id || randomUUID(), word: e.word.trim(), misheard_as: e.misheard_as ?? [] }));
    return this.commit();
  }

  // ----- snippets -----
  upsertSnippet(s: Snippet) {
    const clean: Snippet = { ...s, id: s.id || randomUUID(), trigger: s.trigger.trim(), created_at: s.created_at ?? Date.now() };
    if (!clean.trigger) return this.data;
    const idx = this.data.snippets.findIndex((x) => x.id === clean.id);
    if (idx >= 0) this.data.snippets[idx] = clean;
    else this.data.snippets.unshift(clean);
    return this.commit();
  }

  removeSnippet(id: string) {
    this.data.snippets = this.data.snippets.filter((s) => s.id !== id);
    return this.commit();
  }

  // ----- styles & transforms -----
  setStyleRules(rules: StyleRules) {
    this.data.styleRules = mergeDefaults(defaultStyleRules(), rules);
    this.data.styleRules.appOverrides = rules.appOverrides;
    return this.commit();
  }

  upsertTransform(t: TransformPreset) {
    const clean = { ...t, id: t.id || randomUUID(), name: t.name.trim() };
    if (!clean.name) return this.data;
    const idx = this.data.transforms.findIndex((x) => x.id === clean.id);
    if (idx >= 0) this.data.transforms[idx] = { ...clean, builtin: this.data.transforms[idx].builtin };
    else this.data.transforms.push({ ...clean, builtin: false });
    return this.commit();
  }

  removeTransform(id: string) {
    this.data.transforms = this.data.transforms.filter((t) => t.id !== id || t.builtin);
    return this.commit();
  }

  // ----- stats -----
  private recordStats(h: HistoryEntry) {
    const s = this.data.stats;
    s.totalWords += h.words_count;
    s.totalDictations += 1;
    s.totalDurationMs += h.duration_ms;
    s.totalFixes += h.fixes_count;
    s.wpmWeightedSum += h.wpm * h.words_count;
    s.firstUsedAt ??= h.timestamp;
    const key = dayKey(h.timestamp);
    const d = (s.daily[key] ??= { words: 0, count: 0 });
    d.words += h.words_count;
    d.count += 1;
    d.fixes = (d.fixes ?? 0) + h.fixes_count;
    d.speech_ms = (d.speech_ms ?? 0) + h.duration_ms;
    s.categories[h.category] = (s.categories[h.category] ?? 0) + 1;
    // keep daily map bounded (~1 year)
    const keys = Object.keys(s.daily).sort();
    while (keys.length > 400) delete s.daily[keys.shift()!];
  }

  resetStats() {
    this.data.stats = emptyStats();
    return this.commit();
  }

  insights(): Insights {
    const s = this.data.stats;
    const averageWpm = s.totalWords > 0 ? Math.round(s.wpmWeightedSum / s.totalWords) : 0;
    const typingMinutes = s.totalWords / TYPING_WPM;
    const speakingMinutes = s.totalDurationMs / 60_000;
    const timeSavedMinutes = Math.max(0, typingMinutes - speakingMinutes);

    const daily: Insights['daily'] = [];
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    for (let i = 29; i >= 0; i--) {
      const d = new Date(today.getTime() - i * 86_400_000);
      const key = dayKey(d.getTime());
      daily.push({ date: key, words: s.daily[key]?.words ?? 0, count: s.daily[key]?.count ?? 0 });
    }
    let streakDays = 0;
    for (let i = daily.length - 1; i >= 0; i--) {
      if (daily[i].count > 0) streakDays++;
      else if (i !== daily.length - 1) break;
    }
    const categories = (Object.entries(s.categories) as [AppCategory, number][])
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count);

    return {
      totalWords: s.totalWords,
      totalDictations: s.totalDictations,
      averageWpm,
      totalFixes: s.totalFixes,
      timeSavedMinutes,
      streakDays,
      daily,
      categories,
    };
  }
}
