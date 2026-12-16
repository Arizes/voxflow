export type Style = 'formal' | 'casual' | 'very_casual' | 'excited' | 'code' | 'raw';

export const STYLES: { id: Style; label: string }[] = [
  { id: 'formal', label: 'Formal' },
  { id: 'casual', label: 'Casual' },
  { id: 'very_casual', label: 'Very Casual' },
  { id: 'excited', label: 'Excited' },
  { id: 'code', label: 'Code' },
  { id: 'raw', label: 'Raw' },
];

export type AsrProvider = 'groq' | 'deepgram' | 'openai' | 'custom' | 'server';
export type PolishProvider = 'groq' | 'openai' | 'custom' | 'deterministic';

/** Mirrors voxflow_dictionary. */
export interface DictEntry {
  id: string;
  word: string;
  misheard_as: string[];
  auto_learned: boolean;
  updated_at: string;
  deleted: boolean;
}

/** Mirrors voxflow_snippets. */
export interface Snippet {
  id: string;
  trigger: string;
  expansion: string;
  updated_at: string;
  deleted: boolean;
}

/** Mirrors voxflow_history. `synced` is local-only. */
export interface HistoryItem {
  id: string;
  raw_text: string;
  polished_text: string;
  app_name: string;
  category: string;
  style: Style;
  language: string;
  words_count: number;
  wpm: number;
  fixes_count: number;
  duration_ms: number;
  platform: string;
  created_at: string;
  synced?: boolean;
}

/** Mirrors voxflow_daily_stats (keyed by `day`, YYYY-MM-DD). */
export interface DailyStat {
  day: string;
  words: number;
  dictations: number;
  fixes: number;
  speech_ms: number;
  updated_at: string;
}

/**
 * Local settings. Fields under `keys`, `serverToken`, `supabaseUrl` and
 * `supabaseAnonKey` never leave the device.
 */
export interface Settings {
  style: Style;
  asrProvider: AsrProvider;
  asrModel: string;
  polishProvider: PolishProvider;
  polishModel: string;
  customBaseUrl: string;
  keys: { groq: string; deepgram: string; openai: string; custom: string };
  serverUrl: string;
  serverToken: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  autoSync: boolean;
  /** Last change to synced preferences (style + non-secret provider choices). */
  prefsUpdatedAt: string;
}

export interface AppData {
  settings: Settings;
  dictionary: DictEntry[];
  snippets: Snippet[];
  history: HistoryItem[];
  daily: Record<string, DailyStat>;
  lastSyncAt: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  style: 'casual',
  asrProvider: 'groq',
  asrModel: 'whisper-large-v3-turbo',
  polishProvider: 'groq',
  polishModel: 'llama-3.1-8b-instant',
  customBaseUrl: '',
  keys: { groq: '', deepgram: '', openai: '', custom: '' },
  serverUrl: '',
  serverToken: '',
  supabaseUrl: '',
  supabaseAnonKey: '',
  autoSync: true,
  prefsUpdatedAt: new Date(0).toISOString(),
};

export const EMPTY_DATA: AppData = {
  settings: DEFAULT_SETTINGS,
  dictionary: [],
  snippets: [],
  history: [],
  daily: {},
  lastSyncAt: null,
};
