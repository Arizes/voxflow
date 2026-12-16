import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { MODIFIER_TOKENS, parseAccelerator, uiohookCodes, winVk } from './keys';
import { winHelper } from './winHelper';

type UiohookModule = typeof import('uiohook-napi');

let uiohookMod: UiohookModule | null | undefined;
let uiohookError: string | null = null;

/** Lazily loads the native uiohook-napi module; returns null if unavailable on this OS/arch. */
export function loadUiohook(): UiohookModule | null {
  if (uiohookMod !== undefined) return uiohookMod;
  try {
    const req = createRequire(__filename);
    uiohookMod = req('uiohook-napi') as UiohookModule;
  } catch (err) {
    uiohookError = (err as Error).message;
    uiohookMod = null;
  }
  return uiohookMod;
}

export function uiohookLoadError() {
  return uiohookError;
}

function execQuiet(cmd: string, args: string[], timeoutMs = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err) => resolve(!err));
  });
}

async function viaUiohook(tokens: string[]): Promise<boolean> {
  const mod = loadUiohook();
  if (!mod) return false;
  const main = tokens.filter((t) => !MODIFIER_TOKENS.has(t));
  const mods = tokens.filter((t) => MODIFIER_TOKENS.has(t));
  const mainCode = uiohookCodes(main[main.length - 1] ?? '')[0];
  if (mainCode === undefined) return false;
  const modCodes = mods.map((m) => uiohookCodes(m)[0]).filter((c): c is number => c !== undefined);
  try {
    mod.uIOhook.keyTap(mainCode, modCodes);
    return true;
  } catch {
    return false;
  }
}

async function viaWindows(tokens: string[]): Promise<boolean> {
  const vks = tokens.map(winVk);
  if (vks.some((v) => v === null)) return false;
  try {
    const r = await winHelper.send<{ ok?: boolean; error?: string }>(`keys ${vks.join(',')}`, 1500);
    return !!r.ok;
  } catch {
    return false;
  }
}

async function viaMacOsascript(tokens: string[]): Promise<boolean> {
  const main = tokens.filter((t) => !MODIFIER_TOKENS.has(t)).pop();
  if (!main) return false;
  const using = tokens
    .filter((t) => MODIFIER_TOKENS.has(t))
    .map((t) => ({ Cmd: 'command down', Ctrl: 'control down', Alt: 'option down', Shift: 'shift down' })[t.replace('Right', '')])
    .filter(Boolean);
  const keyCodes: Record<string, number> = { Enter: 36, Tab: 48, Space: 49, Escape: 53, Delete: 51 };
  const action = keyCodes[main] !== undefined ? `key code ${keyCodes[main]}` : `keystroke "${main.toLowerCase()}"`;
  const script = `tell application "System Events" to ${action}${using.length ? ` using {${using.join(', ')}}` : ''}`;
  return execQuiet('osascript', ['-e', script]);
}

async function viaXdotool(tokens: string[]): Promise<boolean> {
  const map: Record<string, string> = {
    Ctrl: 'ctrl', Alt: 'alt', Shift: 'shift', Cmd: 'super', Enter: 'Return', Space: 'space', Escape: 'Escape', Insert: 'Insert', Tab: 'Tab',
  };
  const combo = tokens.map((t) => map[t.replace('Right', '')] ?? t.toLowerCase()).join('+');
  return execQuiet('xdotool', ['key', '--clearmodifiers', combo]);
}

/**
 * Sends a key chord (e.g. "Ctrl+V", "Ctrl+Shift+V", "Cmd+V", "Enter") to whatever app has focus,
 * without touching focus ourselves. Tries the fastest native path first and falls back.
 */
export async function sendChord(chord: string): Promise<boolean> {
  const tokens = parseAccelerator(chord);
  if (tokens.length === 0) return false;
  if (process.platform === 'win32') {
    if (await viaWindows(tokens)) return true;
    return viaUiohook(tokens);
  }
  if (await viaUiohook(tokens)) return true;
  if (process.platform === 'darwin') return viaMacOsascript(tokens);
  return viaXdotool(tokens);
}
