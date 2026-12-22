import { globalShortcut, systemPreferences } from 'electron';
import type { DictationMode, HotkeySettings, HotkeyStatus } from '../shared/types';
import { MODIFIER_TOKENS, parseAccelerator, toElectronAccelerator, uiohookCodes, type KeyToken } from './keys';
import { loadUiohook, uiohookLoadError } from './keySender';
import { winHelper } from './winHelper';

/** High-level actions the dictation controller reacts to. */
export interface HotkeyActions {
  start(mode: DictationMode, handsFree: boolean): void;
  stop(): void;
  lock(): void;
  cancel(reason: 'escape' | 'short-tap'): void;
  pasteLast(): void;
  /** true while a recording session (any source) is active */
  isRecording(): boolean;
  isHandsFree(): boolean;
}

interface Binding {
  id: 'ptt' | 'command' | 'pasteLast';
  tokens: KeyToken[];
  active: boolean;
}

const GENERIC_MOD: Record<string, string> = {
  Ctrl: 'Ctrl', RightCtrl: 'Ctrl', Alt: 'Alt', RightAlt: 'Alt', Shift: 'Shift', RightShift: 'Shift', Cmd: 'Cmd', RightCmd: 'Cmd',
};
const MOD_CODES: Record<number, string> = {
  29: 'Ctrl', 3613: 'Ctrl', 56: 'Alt', 3640: 'Alt', 42: 'Shift', 54: 'Shift', 3675: 'Cmd', 3676: 'Cmd',
};
const ESC_CODE = 1;
const MASK_VK = 0xe8; // unassigned VK: suppresses Start menu / Alt menu-bar activation on Windows

/**
 * Tap/hold gesture recognizer for one shortcut (Wispr-style):
 *  - hold ≥ threshold  → push-to-talk; release stops & transcribes
 *  - double-tap        → locks hands-free; next tap stops & transcribes
 *  - single short tap  → discarded (cancelled silently) after the double-tap window
 */
class Gesture {
  private pressedAt = 0;
  private tapTimer: NodeJS.Timeout | null = null;
  private ignoreUp = false;
  private ownsSession = false;

  constructor(
    private readonly mode: DictationMode,
    private readonly actions: HotkeyActions,
    private readonly cfg: () => HotkeySettings,
  ) {}

  down() {
    const a = this.actions;
    if (this.tapTimer) {
      // second tap inside the window → hands-free lock
      clearTimeout(this.tapTimer);
      this.tapTimer = null;
      this.ignoreUp = true;
      a.lock();
      return;
    }
    if (a.isRecording()) {
      // tap while recording (hands-free or started elsewhere) → stop & transcribe
      this.ignoreUp = true;
      this.ownsSession = false;
      a.stop();
      return;
    }
    this.pressedAt = Date.now();
    this.ignoreUp = false;
    this.ownsSession = true;
    a.start(this.mode, false);
  }

  up() {
    if (this.ignoreUp) {
      this.ignoreUp = false;
      return;
    }
    if (!this.ownsSession) return;
    const held = Date.now() - this.pressedAt;
    if (held >= this.cfg().holdThresholdMs) {
      this.ownsSession = false;
      if (!this.actions.isHandsFree()) this.actions.stop();
      return;
    }
    // short tap: wait for a possible second tap
    this.tapTimer = setTimeout(() => {
      this.tapTimer = null;
      this.ownsSession = false;
      if (this.actions.isRecording() && !this.actions.isHandsFree()) this.actions.cancel('short-tap');
    }, this.cfg().doubleTapWindowMs);
  }

  reset() {
    if (this.tapTimer) clearTimeout(this.tapTimer);
    this.tapTimer = null;
    this.ignoreUp = false;
    this.ownsSession = false;
  }
}

export class HotkeyEngine {
  private backend: HotkeyStatus['backend'] = 'none';
  private errors: string[] = [];
  private bindings: Binding[] = [];
  private pressed = new Set<number>();
  private suspended = false;
  private uiohookStarted = false;
  private gestures: Record<'ptt' | 'command', Gesture>;
  private settings: HotkeySettings;
  private escRegistered = false;

  constructor(private readonly actions: HotkeyActions, settings: HotkeySettings) {
    this.settings = settings;
    const cfg = () => this.settings;
    this.gestures = {
      ptt: new Gesture('dictation', actions, cfg),
      command: new Gesture('command', actions, cfg),
    };
  }

  status(): HotkeyStatus {
    return { backend: this.backend, holdSupported: this.backend === 'uiohook', errors: [...this.errors] };
  }

  setSuspended(s: boolean) {
    this.suspended = s;
    this.pressed.clear();
    for (const b of this.bindings) b.active = false;
    if (this.backend === 'globalShortcut') {
      if (s) globalShortcut.unregisterAll();
      else this.registerGlobalShortcuts();
    }
  }

  /** Forget held keys. Key-up events are lost while the screen is locked or the PC sleeps. */
  resetKeys() {
    this.pressed.clear();
    for (const b of this.bindings) b.active = false;
    Object.values(this.gestures).forEach((g) => g.reset());
  }

  start() {
    this.errors = [];
    this.buildBindings();
    if (this.tryUiohook()) {
      this.backend = 'uiohook';
      return;
    }
    this.backend = this.registerGlobalShortcuts() ? 'globalShortcut' : 'none';
  }

  update(settings: HotkeySettings) {
    this.settings = settings;
    this.errors = [];
    this.buildBindings();
    Object.values(this.gestures).forEach((g) => g.reset());
    if (this.backend === 'globalShortcut' || this.backend === 'none') {
      this.backend = this.registerGlobalShortcuts() ? 'globalShortcut' : 'none';
    }
  }

  dispose() {
    globalShortcut.unregisterAll();
    if (this.uiohookStarted) {
      try {
        loadUiohook()?.uIOhook.stop();
      } catch {
        /* noop */
      }
      this.uiohookStarted = false;
    }
  }

  /** Called by the controller whenever recording starts/stops (used for Esc registration in fallback mode). */
  onRecordingChanged(recording: boolean) {
    if (this.backend !== 'globalShortcut') return;
    if (recording && !this.escRegistered) {
      this.escRegistered = globalShortcut.register('Escape', () => this.actions.cancel('escape'));
    } else if (!recording && this.escRegistered) {
      globalShortcut.unregister('Escape');
      this.escRegistered = false;
    }
  }

  private buildBindings() {
    const s = this.settings;
    this.bindings = [
      { id: 'ptt' as const, tokens: parseAccelerator(s.pushToTalk), active: false },
      { id: 'command' as const, tokens: parseAccelerator(s.commandMode), active: false },
      { id: 'pasteLast' as const, tokens: parseAccelerator(s.pasteLast), active: false },
    ].filter((b) => b.tokens.length > 0);
  }

  // ---------------- uiohook (full hold/tap support) ----------------

  private tryUiohook(): boolean {
    if (process.env.VOXFLOW_DISABLE_UIOHOOK) {
      this.errors.push('uiohook disabled via VOXFLOW_DISABLE_UIOHOOK');
      return false;
    }
    if (process.platform === 'darwin' && !systemPreferences.isTrustedAccessibilityClient(false)) {
      systemPreferences.isTrustedAccessibilityClient(true); // shows the macOS permission prompt
      this.errors.push('Accessibility permission required for hold-to-talk. Grant it, then restart VoxFlow.');
      return false;
    }
    const mod = loadUiohook();
    if (!mod) {
      this.errors.push(`Native keyboard hook unavailable: ${uiohookLoadError() ?? 'unknown error'}`);
      return false;
    }
    try {
      const hook = mod.uIOhook;
      hook.on('keydown', (e) => this.onKey(e.keycode, true));
      hook.on('keyup', (e) => this.onKey(e.keycode, false));
      hook.start();
      this.uiohookStarted = true;
      return true;
    } catch (err) {
      this.errors.push(`Keyboard hook failed to start: ${(err as Error).message}`);
      return false;
    }
  }

  private heldModifiers(): Set<string> {
    const mods = new Set<string>();
    for (const code of this.pressed) if (MOD_CODES[code]) mods.add(MOD_CODES[code]);
    return mods;
  }

  private tokenHeld(t: KeyToken) {
    return uiohookCodes(t).some((c) => this.pressed.has(c));
  }

  private onKey(code: number, isDown: boolean) {
    if (this.suspended) return;
    const wasDown = this.pressed.has(code);
    if (isDown) this.pressed.add(code);
    else this.pressed.delete(code);
    if (isDown && wasDown) return; // auto-repeat

    if (isDown && code === ESC_CODE && this.actions.isRecording()) {
      this.actions.cancel('escape');
      return;
    }

    const held = this.heldModifiers();
    for (const b of this.bindings) {
      const allHeld = b.tokens.every((t) => this.tokenHeld(t));
      let active: boolean;
      if (b.active) {
        active = allHeld; // stay active until one of its own keys is released
      } else {
        const required = new Set(b.tokens.filter((t) => MODIFIER_TOKENS.has(t)).map((t) => GENERIC_MOD[t]));
        const exact = held.size === required.size && [...required].every((m) => held.has(m));
        active = allHeld && exact && isDown;
      }
      if (active === b.active) continue;
      b.active = active;
      if (active) this.onBindingDown(b);
      else this.onBindingUp(b);
    }
  }

  private maskModifierRelease(b: Binding) {
    if (process.platform !== 'win32') return;
    if (b.tokens.some((t) => GENERIC_MOD[t] === 'Cmd' || GENERIC_MOD[t] === 'Alt')) {
      winHelper.send(`tap ${MASK_VK}`, 800).catch(() => undefined);
    }
  }

  private onBindingDown(b: Binding) {
    this.maskModifierRelease(b);
    if (b.id === 'pasteLast') this.actions.pasteLast();
    else this.gestures[b.id].down();
  }

  private onBindingUp(b: Binding) {
    if (b.id === 'pasteLast') return;
    this.gestures[b.id].up();
  }

  // ---------------- globalShortcut fallback (toggle semantics) ----------------

  private registerGlobalShortcuts(): boolean {
    globalShortcut.unregisterAll();
    this.escRegistered = false;
    if (this.suspended) return true;
    let any = false;
    const reg = (acc: string, fn: () => void, label: string) => {
      const electronAcc = toElectronAccelerator(acc);
      if (!electronAcc) {
        this.errors.push(`${label}: "${acc}" needs a non-modifier key in fallback mode`);
        return;
      }
      try {
        if (globalShortcut.register(electronAcc, fn)) any = true;
        else this.errors.push(`${label}: "${acc}" is already in use by another app`);
      } catch (err) {
        this.errors.push(`${label}: ${(err as Error).message}`);
      }
    };
    const toggle = (mode: DictationMode) => () => {
      if (this.actions.isRecording()) this.actions.stop();
      else this.actions.start(mode, true);
    };
    reg(this.settings.pushToTalk, toggle('dictation'), 'Dictation');
    reg(this.settings.commandMode, toggle('command'), 'Command Mode');
    reg(this.settings.pasteLast, () => this.actions.pasteLast(), 'Paste last');
    return any;
  }
}
