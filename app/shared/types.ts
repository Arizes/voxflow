// Shared types between Electron main, preload and the React renderer.
// Engine payload shapes mirror docs/API_CONTRACT.md.

export const ENGINE_PORT_DEFAULT = 18421;

export type AppCategory =
  | 'email'
  | 'work_messaging'
  | 'personal_messaging'
  | 'code'
  | 'ai_terminal'
  | 'other';

export type StyleId = 'formal' | 'casual' | 'very_casual' | 'excited' | 'code' | 'raw';

export type DictationMode = 'dictation' | 'command';

export type PolishProvider = 'deterministic' | 'ollama' | 'openai_compatible';

export type AsrBackendId =
  | 'parakeet-ultra'
  | 'parakeet-v3'
  | 'parakeet-v2'
  | 'cohere-transcribe-nano'
  | 'cohere-transcribe'
  | 'qwen3-asr-0.6b'
  | 'qwen3-asr-1.7b'
  | 'whisper-turbo'
  | 'whisper-small'
  | 'deepgram'
  | 'cloud';

/** @deprecated alias kept for existing imports. */
export type AsrBackend = AsrBackendId;

export const CATEGORIES: { id: AppCategory; label: string; hint: string }[] = [
  { id: 'email', label: 'Email', hint: 'Gmail, Outlook, Superhuman, Apple Mail' },
  { id: 'work_messaging', label: 'Work Messaging', hint: 'Slack, Teams, Google Chat, Linear' },
  { id: 'personal_messaging', label: 'Personal Messaging', hint: 'WhatsApp, iMessage, Telegram, Discord' },
  { id: 'code', label: 'Code / IDE', hint: 'VS Code, Cursor, JetBrains, Zed, Xcode' },
  { id: 'ai_terminal', label: 'AI / Terminal', hint: 'ChatGPT, Claude, Windows Terminal, iTerm' },
  { id: 'other', label: 'Other', hint: 'Everything else (docs, notes, browsers)' },
];

export const STYLES: { id: StyleId; label: string; description: string }[] = [
  { id: 'formal', label: 'Formal', description: 'Full sentences, proper capitalization and punctuation.' },
  { id: 'casual', label: 'Casual', description: 'Natural capitalization, lighter punctuation.' },
  { id: 'very_casual', label: 'Very Casual', description: 'Lowercase, no trailing period, chatty.' },
  { id: 'excited', label: 'Excited', description: 'Upbeat tone with exclamation where it fits!' },
  { id: 'code', label: 'Code', description: 'Literal identifiers, no trailing period, terse.' },
  { id: 'raw', label: 'Raw', description: 'Dictionary + snippets only, no AI rewriting.' },
];

// ---------- Engine contract ----------

export interface EngineHealth {
  status: string;
  version: string;
  active_model: string | null;
  model_loaded: boolean;
  recording: boolean;
  platform: string;
}

export interface AudioDevice {
  id: number;
  name: string;
  is_default: boolean;
  sample_rate: number;
}

export interface AppContext {
  app_name: string;
  window_title: string;
  category: AppCategory;
  style: StyleId;
  selected_text: string;
  text_before_cursor: string;
  text_after_cursor: string;
}

export interface PolishingConfig {
  enabled: boolean;
  provider: PolishProvider;
  base_url: string;
  api_key: string;
  model: string;
  timeout_ms: number;
}

export interface AsrConfig {
  backend: AsrBackend;
  cloud_base_url: string;
  cloud_api_key: string;
  cloud_model: string;
}

export interface StopRecordingResponse {
  session_id: string;
  raw_text: string;
  polished_text: string;
  language: string;
  duration_ms: number;
  speech_duration_ms: number;
  asr_latency_ms: number;
  polish_latency_ms: number;
  polishing_applied: boolean;
  polishing_provider_used: string;
  fallback_reason: string | null;
  fixes_count: number;
  words_count: number;
  wpm: number;
  press_enter: boolean;
}

export interface PolishResponse {
  raw_text: string;
  polished_text: string;
  polishing_applied: boolean;
  polishing_provider_used: string;
  fallback_reason: string | null;
  fixes_count: number;
  polish_latency_ms: number;
  press_enter: boolean;
}

export interface EngineModel {
  id: string;
  name: string;
  backend: string;
  languages: string;
  size_mb: number;
  license: string;
  recommended: boolean;
  installed: boolean;
  downloading: boolean;
  download_progress: number;
  description: string;
}

export type EngineStateName = 'idle' | 'recording' | 'transcribing' | 'polishing' | 'done' | 'error';

export interface AudioLevelEvent {
  type: 'audio_level';
  rms: number;
  peak: number;
  bands: number[];
  speech_detected: boolean;
}
export interface EngineStateEvent {
  type: 'state';
  state: EngineStateName;
  message: string;
}
export interface DownloadProgressEvent {
  type: 'download_progress';
  model_id: string;
  progress: number;
  status: 'downloading' | 'installed' | 'error';
  error: string | null;
}
export type EngineEvent = AudioLevelEvent | EngineStateEvent | DownloadProgressEvent;

export type EngineConnection = 'starting' | 'connected' | 'offline' | 'error';

export interface EngineStatus {
  connection: EngineConnection;
  managed: boolean; // true if VoxFlow spawned the engine itself
  wsConnected: boolean;
  health: EngineHealth | null;
  message: string;
  baseUrl: string;
  restarts: number;
}

// ---------- Local data store ----------

export interface HistoryEntry {
  id: string;
  timestamp: number;
  raw_text: string;
  polished_text: string;
  app_name: string;
  window_title: string;
  category: AppCategory;
  style: StyleId;
  mode: DictationMode;
  language: string;
  words_count: number;
  wpm: number;
  fixes_count: number;
  duration_ms: number;
  asr_latency_ms: number;
  polish_latency_ms: number;
  provider: string;
  injected: boolean;
  undone: boolean;
}

export interface DictionaryEntry {
  id: string;
  word: string;
  misheard_as: string[];
  auto_learned?: boolean;
  created_at?: number;
}

export interface Snippet {
  id: string;
  trigger: string;
  expansion: string;
  created_at?: number;
}

export interface AppOverride {
  id: string;
  /** case-insensitive substring matched against process name or window title */
  match: string;
  category?: AppCategory;
  style?: StyleId;
  /** optional per-app paste chord override, e.g. "Ctrl+Shift+V" or "Shift+Insert" */
  pasteChord?: string;
}

export interface StyleRules {
  categories: Record<AppCategory, StyleId>;
  appOverrides: AppOverride[];
}

export interface TransformPreset {
  id: string;
  name: string;
  instruction: string;
  builtin: boolean;
}

export interface HotkeySettings {
  pushToTalk: string;
  commandMode: string;
  pasteLast: string;
  cancel: string;
  holdThresholdMs: number;
  doubleTapWindowMs: number;
}

export interface SyncStatus {
  email: string | null;
  busy: boolean;
  error: string | null;
}

export interface Settings {
  remoteServer?: { enabled: boolean; url: string; apiToken: string };
  sync?: { enabled: boolean; supabaseUrl: string; supabaseAnonKey: string; autoSync: boolean; lastSyncedAt?: string | null; userEmail?: string | null };
  hotkeys: HotkeySettings;
  microphoneId: number | null;
  language: string;
  asr: AsrConfig;
  polishing: PolishingConfig;
  whisperMode: boolean;
  soundsEnabled: boolean;
  showPill: boolean;
  closeToTray: boolean;
  launchAtLogin: boolean;
  /** -1 = never store, 0 = keep forever, N = days */
  historyRetentionDays: number;
  restoreClipboard: boolean;
  clipboardRestoreDelayMs: number;
  onboardingDone: boolean;
}

export interface StatsAggregate {
  totalWords: number;
  totalDictations: number;
  totalDurationMs: number;
  totalFixes: number;
  wpmWeightedSum: number; // sum of wpm * words for weighted average
  daily: Record<string, { words: number; count: number; fixes?: number; speech_ms?: number }>;
  categories: Partial<Record<AppCategory, number>>;
  firstUsedAt: number | null;
}

export interface AppData {
  syncMeta?: { clocks: Record<string, string>; removed: Record<string, boolean>; owner?: string };
  version: number;
  history: HistoryEntry[];
  dictionary: DictionaryEntry[];
  snippets: Snippet[];
  styleRules: StyleRules;
  transforms: TransformPreset[];
  settings: Settings;
  stats: StatsAggregate;
}

export interface Insights {
  totalWords: number;
  totalDictations: number;
  averageWpm: number;
  totalFixes: number;
  timeSavedMinutes: number;
  streakDays: number;
  daily: { date: string; words: number; count: number }[];
  categories: { category: AppCategory; count: number }[];
}

// ---------- Dictation runtime state ----------

export type DictationPhase = 'idle' | 'recording' | 'transcribing' | 'polishing' | 'done' | 'error';

export interface DictationState {
  phase: DictationPhase;
  mode: DictationMode;
  handsFree: boolean;
  startedAt: number | null;
  source: 'hotkey' | 'pill' | 'hub' | 'tray' | null;
  message: string;
  /** text offered for manual copy when injection failed */
  fallbackText: string | null;
  lastText: string | null;
  appName: string | null;
  category: AppCategory | null;
}

export interface StartDictationOptions {
  mode?: DictationMode;
  source?: DictationState['source'];
  handsFree?: boolean;
}

export interface StopDictationOptions {
  /** when false, the result is returned to the caller instead of being pasted */
  inject?: boolean;
}

export interface DictationResult {
  ok: boolean;
  error?: string;
  response?: StopRecordingResponse;
  entry?: HistoryEntry;
  injected?: boolean;
}

export interface HotkeyStatus {
  backend: 'uiohook' | 'globalShortcut' | 'none';
  holdSupported: boolean;
  errors: string[];
}

export interface ActiveWindowInfo {
  app_name: string;
  window_title: string;
  category: AppCategory;
  style: StyleId;
  pasteChord: string;
}

export type HubPage =
  | 'home'
  | 'dictionary'
  | 'snippets'
  | 'styles'
  | 'playground'
  | 'models'
  | 'settings';

// ---------- Preload bridge ----------

export type Unsubscribe = () => void;

export interface EngineRequestResult<T = unknown> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

export interface VoxflowBridge {
  platform: string;
  sync: {
    getStatus(): Promise<SyncStatus>;
    signInWithGitHub(): Promise<SyncStatus>;
    signInWithGoogle(): Promise<SyncStatus>;
    signOut(): Promise<SyncStatus>;
    syncNow(): Promise<SyncStatus>;
  };
  data: {
    get(): Promise<AppData>;
    insights(): Promise<Insights>;
    updateSettings(patch: DeepPartial<Settings>): Promise<AppData>;
    upsertDictionary(entry: DictionaryEntry): Promise<AppData>;
    removeDictionary(id: string): Promise<AppData>;
    replaceDictionary(entries: DictionaryEntry[]): Promise<AppData>;
    upsertSnippet(snippet: Snippet): Promise<AppData>;
    removeSnippet(id: string): Promise<AppData>;
    setStyleRules(rules: StyleRules): Promise<AppData>;
    upsertTransform(t: TransformPreset): Promise<AppData>;
    removeTransform(id: string): Promise<AppData>;
    setHistoryUndone(id: string, undone: boolean): Promise<AppData>;
    removeHistory(id: string): Promise<AppData>;
    clearHistory(): Promise<AppData>;
    resetStats(): Promise<AppData>;
    onChanged(cb: (data: AppData) => void): Unsubscribe;
  };
  engine: {
    status(): Promise<EngineStatus>;
    request<T = unknown>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<EngineRequestResult<T>>;
    restart(): Promise<EngineStatus>;
    onStatus(cb: (s: EngineStatus) => void): Unsubscribe;
    onEvent(cb: (e: EngineEvent) => void): Unsubscribe;
  };
  dictation: {
    state(): Promise<DictationState>;
    start(opts?: StartDictationOptions): Promise<{ ok: boolean; error?: string }>;
    stop(opts?: StopDictationOptions): Promise<DictationResult>;
    cancel(): Promise<void>;
    toggle(): Promise<void>;
    onState(cb: (s: DictationState) => void): Unsubscribe;
    onSound(cb: (sound: 'start' | 'stop' | 'cancel' | 'error') => void): Unsubscribe;
  };
  context: {
    detect(): Promise<ActiveWindowInfo>;
  };
  hotkeys: {
    status(): Promise<HotkeyStatus>;
    suspend(suspended: boolean): Promise<void>;
  };
  pill: {
    setInteractive(interactive: boolean): void;
    toggle(): Promise<boolean>;
  };
  clipboard: {
    copy(text: string): Promise<void>;
    pasteLast(): Promise<boolean>;
  };
  window: {
    openModels(): Promise<void>;
    onNavigate(cb: (page: HubPage) => void): Unsubscribe;
    openExternal(url: string): Promise<void>;
    quit(): Promise<void>;
  };
  files: {
    saveText(defaultName: string, content: string): Promise<boolean>;
    openText(filters?: { name: string; extensions: string[] }[]): Promise<string | null>;
  };
}

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? (T[K] extends unknown[] ? T[K] : DeepPartial<T[K]>) : T[K];
};
