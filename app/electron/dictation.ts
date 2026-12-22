import { EventEmitter } from 'node:events';
import type {
  ActiveWindowInfo,
  AppContext,
  AsrConfig,
  DictationResult,
  DictationState,
  EngineEvent,
  StartDictationOptions,
  Settings,
  StopDictationOptions,
  StopRecordingResponse,
} from '../shared/types';
import { getForegroundWindow, resolveContext } from './activeWindow';
import type { EngineManager } from './engineManager';
import type { DataStore } from './store';
import type { TextInjector } from './textInjector';

export type SoundName = 'start' | 'stop' | 'cancel' | 'error';

const IDLE: DictationState = {
  phase: 'idle',
  mode: 'dictation',
  handsFree: false,
  startedAt: null,
  source: null,
  message: '',
  fallbackText: null,
  lastText: null,
  appName: null,
  category: null,
};

const HUB_CONTEXT: ActiveWindowInfo = {
  app_name: 'VoxFlow',
  window_title: 'VoxFlow Test Pad',
  category: 'other',
  style: 'formal',
  pasteChord: '',
};

/** The speech backend to use, as the engine expects it. */
function engineAsr(s: Settings): AsrConfig | { backend: 'remote_voxflow'; cloud_base_url: string; cloud_api_key: string } {
  if (!s.remoteServer?.enabled) return s.asr;
  return { backend: 'remote_voxflow', cloud_base_url: s.remoteServer.url, cloud_api_key: s.remoteServer.apiToken };
}

/**
 * Orchestrates one dictation session end-to-end:
 * context detection → engine recording → transcription/polish → injection → history.
 */
export class DictationController extends EventEmitter {
  private state: DictationState = { ...IDLE };
  private sessionId: string | null = null;
  private startPromise: Promise<boolean> | null = null;
  private contextPromise: Promise<ActiveWindowInfo> | null = null;
  /** the current recording attempt; `cancelled` stays with it even after a new one starts */
  private run = { cancelled: false };
  private cancelling: Promise<unknown> = Promise.resolve();
  private resetTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly engine: EngineManager,
    private readonly store: DataStore,
    private readonly injector: TextInjector,
  ) {
    super();
    engine.on('event', (e: EngineEvent) => this.onEngineEvent(e));
  }

  getState(): DictationState {
    return { ...this.state };
  }

  isRecording() {
    return this.state.phase === 'recording';
  }

  isBusy() {
    return this.state.phase === 'recording' || this.state.phase === 'transcribing' || this.state.phase === 'polishing';
  }

  isHandsFree() {
    return this.state.phase === 'recording' && this.state.handsFree;
  }

  private set(patch: Partial<DictationState>) {
    this.state = { ...this.state, ...patch };
    this.emit('state', this.getState());
  }

  private sound(name: SoundName) {
    if (this.store.settings.soundsEnabled) this.emit('sound', name);
  }

  private scheduleIdle(ms: number) {
    if (this.resetTimer) clearTimeout(this.resetTimer);
    this.resetTimer = setTimeout(() => {
      if (!this.isBusy()) this.set({ ...IDLE, lastText: this.state.lastText });
    }, ms);
  }

  private fail(message: string, fallbackText: string | null = null) {
    this.sessionId = null;
    this.set({ phase: 'error', message, fallbackText });
    this.sound('error');
    this.scheduleIdle(fallbackText ? 12_000 : 5_000);
  }

  dismiss() {
    if (!this.isBusy()) this.set({ ...IDLE, lastText: this.state.lastText });
  }

  private onEngineEvent(e: EngineEvent) {
    if (e.type !== 'state') return;
    if (e.state === 'polishing' && this.state.phase === 'transcribing') this.set({ phase: 'polishing' });
    // Engine errors are reported by the HTTP call that caused them. Failing here as well would
    // show them twice, and would abandon a live recording when another client's request fails.
  }

  async start(opts: StartDictationOptions = {}): Promise<{ ok: boolean; error?: string }> {
    if (this.isBusy()) return { ok: false, error: 'A dictation is already in progress' };
    if (this.resetTimer) clearTimeout(this.resetTimer);

    const status = this.engine.getStatus();
    if (status.connection !== 'connected') {
      this.fail(status.connection === 'starting' ? 'Engine is still starting…' : 'VoxFlow engine is offline');
      return { ok: false, error: 'engine offline' };
    }

    const mode = opts.mode ?? 'dictation';
    const source = opts.source ?? 'hotkey';
    const run = { cancelled: false };
    this.run = run;
    this.set({
      ...IDLE,
      lastText: this.state.lastText,
      phase: 'recording',
      mode,
      source,
      handsFree: !!opts.handsFree,
      startedAt: Date.now(),
    });
    this.sound('start');

    // capture context while the target app still has focus
    const rules = this.store.get().styleRules;
    this.contextPromise =
      source === 'hub' ? Promise.resolve(HUB_CONTEXT) : getForegroundWindow().then((w) => resolveContext(w, rules));
    this.contextPromise.then((c) => {
      if (this.run === run && this.state.phase === 'recording') this.set({ appName: c.app_name || null, category: c.category });
    });

    const s = this.store.settings;
    const request = () =>
      this.engine.request<{ session_id: string; status: string }>('POST', '/recording/start', {
        device_id: s.microphoneId,
        whisper_mode: s.whisperMode,
        mode,
        // lets the engine connect to the provider while the user is still speaking
        asr: engineAsr(s),
        polishing: s.polishing,
      }, 8000);
    const startP = this.cancelling.then(async () => {
      let r = await request();
      if (r.status === 409) {
        // An earlier session was orphaned (timeout or crash). Release the microphone and retry once.
        const freed = await this.engine.request('POST', '/recording/cancel', { session_id: null }, 4000);
        if (freed.ok) r = await request();
      }
      if (!r.ok || !r.data) {
        if (!run.cancelled) this.fail(r.error ?? 'Could not start recording');
        return false;
      }
      this.sessionId = r.data.session_id;
      return true;
    });
    this.startPromise = startP;
    const ok = await startP;
    if (run.cancelled) return { ok: false, error: 'cancelled' };
    return ok ? { ok: true } : { ok: false, error: this.state.message };
  }

  lock() {
    if (this.state.phase === 'recording') this.set({ handsFree: true });
  }

  async cancel() {
    if (this.state.phase !== 'recording') return;
    this.run.cancelled = true;
    const startP = this.startPromise;
    // The next start() waits for this, so a quick restart never races the microphone release.
    this.cancelling = (async () => {
      if (!(await startP)) return;
      const sid = this.sessionId;
      this.sessionId = null;
      if (sid) await this.engine.request('POST', '/recording/cancel', { session_id: sid }, 4000);
    })();
    this.set({ ...IDLE, lastText: this.state.lastText });
    this.sound('cancel');
    await this.cancelling;
  }

  async stop(opts: StopDictationOptions = {}): Promise<DictationResult> {
    if (this.state.phase !== 'recording') return { ok: false, error: 'Not recording' };
    const inject = opts.inject ?? this.state.source !== 'hub';
    const { mode, source } = this.state;
    this.set({ phase: 'transcribing', handsFree: false });
    this.sound('stop');

    const started = await this.startPromise;
    if (!started || !this.sessionId) {
      return { ok: false, error: this.state.message || 'Recording did not start' };
    }
    const sid = this.sessionId;
    const ctx = (await this.contextPromise) ?? HUB_CONTEXT;
    // Copy the selection only now: a synthetic Ctrl+C while the hotkey is held releases the user's
    // modifier keys, which ended the recording early and let the held key type over the selection.
    const selected =
      mode === 'command' && source !== 'hub' ? await this.injector.captureSelection().catch(() => '') : '';
    const data = this.store.get();
    const s = data.settings;

    const appContext: AppContext = {
      app_name: ctx.app_name,
      window_title: ctx.window_title,
      category: ctx.category,
      style: ctx.style,
      selected_text: selected,
      text_before_cursor: '',
      text_after_cursor: '',
    };

    const r = await this.engine.request<StopRecordingResponse>(
      'POST',
      '/recording/stop',
      {
        session_id: sid,
        language: s.language,
        app_context: appContext,
        dictionary: data.dictionary.map((d) => ({ word: d.word, misheard_as: d.misheard_as })),
        snippets: data.snippets.map((x) => ({ trigger: x.trigger, expansion: x.expansion })),
        polishing: s.polishing,
        asr: engineAsr(s),
        mode,
      },
      120_000,
    );
    this.sessionId = null;

    if (!r.ok || !r.data) {
      if (r.status === 422 && /^No speech/.test(r.error ?? '')) {
        this.set({ phase: 'done', message: 'No speech detected' });
        this.scheduleIdle(1400);
      } else this.fail(r.error ?? 'Transcription failed');
      return { ok: false, error: r.error };
    }
    const res = r.data;
    const text = (res.polished_text || res.raw_text || '').trim();
    if (!text) {
      this.set({ phase: 'done', message: 'No speech detected' });
      this.scheduleIdle(1400);
      return { ok: true, response: res, injected: false };
    }

    let injected = false;
    if (inject) {
      const ir = await this.injector.inject(text, {
        pasteChord: ctx.pasteChord,
        pressEnter: res.press_enter,
        restoreClipboard: s.restoreClipboard,
        restoreDelayMs: s.clipboardRestoreDelayMs,
      });
      injected = ir.ok;
      if (!ir.ok) {
        const entry = this.record(res, ctx, mode, false);
        this.fail(`Couldn't paste into ${ctx.app_name || 'the active app'} — text copied`, text);
        return { ok: true, response: res, entry, injected: false };
      }
    } else {
      this.injector.setLast(text);
    }

    const entry = this.record(res, ctx, mode, injected);
    this.set({ phase: 'done', message: '', lastText: text, fallbackText: null });
    this.scheduleIdle(1200);
    return { ok: true, response: res, entry, injected };
  }

  private record(res: StopRecordingResponse, ctx: ActiveWindowInfo, mode: DictationState['mode'], injected: boolean) {
    return this.store.addHistory({
      raw_text: res.raw_text,
      polished_text: res.polished_text || res.raw_text,
      app_name: ctx.app_name,
      window_title: ctx.window_title,
      category: ctx.category,
      style: ctx.style,
      mode,
      language: res.language,
      words_count: res.words_count,
      wpm: res.wpm,
      fixes_count: res.fixes_count,
      duration_ms: res.duration_ms,
      asr_latency_ms: res.asr_latency_ms,
      polish_latency_ms: res.polish_latency_ms,
      provider: res.polishing_provider_used,
      injected,
    });
  }
}
