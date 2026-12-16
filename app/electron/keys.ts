// Key token parsing shared by the hotkey engine and the text injector.
// Accelerator strings look like "Ctrl+Shift+Space", "Ctrl+Win", "Alt+Shift+Z", "Ctrl+Cmd+V".

export type KeyToken = string;

const ALIASES: Record<string, KeyToken> = {
  control: 'Ctrl',
  ctrl: 'Ctrl',
  cmdorctrl: process.platform === 'darwin' ? 'Cmd' : 'Ctrl',
  commandorcontrol: process.platform === 'darwin' ? 'Cmd' : 'Ctrl',
  cmd: 'Cmd',
  command: 'Cmd',
  meta: 'Cmd',
  super: 'Cmd',
  win: 'Cmd',
  windows: 'Cmd',
  alt: 'Alt',
  option: 'Alt',
  opt: 'Alt',
  altgr: 'RightAlt',
  shift: 'Shift',
  rightctrl: 'RightCtrl',
  rightalt: 'RightAlt',
  rightshift: 'RightShift',
  rightcmd: 'RightCmd',
  space: 'Space',
  spacebar: 'Space',
  esc: 'Escape',
  escape: 'Escape',
  enter: 'Enter',
  return: 'Enter',
  tab: 'Tab',
  insert: 'Insert',
  ins: 'Insert',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  capslock: 'CapsLock',
  fn: 'Fn',
  '`': 'Backquote',
  backquote: 'Backquote',
};

export const MODIFIER_TOKENS = new Set(['Ctrl', 'Alt', 'Shift', 'Cmd', 'RightCtrl', 'RightAlt', 'RightShift', 'RightCmd']);

export function normalizeToken(raw: string): KeyToken {
  const t = raw.trim();
  const lower = t.toLowerCase();
  if (ALIASES[lower]) return ALIASES[lower];
  if (/^[a-z0-9]$/i.test(t)) return t.toUpperCase();
  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(t)) return t.toUpperCase();
  return t;
}

export function parseAccelerator(acc: string): KeyToken[] {
  return acc
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean)
    .map(normalizeToken);
}

/** Display string, platform-aware ("Cmd" → "⌘" on mac, "Win" on Windows). */
export function displayAccelerator(acc: string): string {
  return parseAccelerator(acc)
    .map((t) => {
      if (t === 'Cmd') return process.platform === 'darwin' ? 'Cmd' : process.platform === 'win32' ? 'Win' : 'Super';
      return t;
    })
    .join('+');
}

// ---------------- uiohook keycodes ----------------
// Values from uiohook-napi's UiohookKey table (libuiohook VC_* codes).
const UIOHOOK_LETTERS: Record<string, number> = {
  Q: 16, W: 17, E: 18, R: 19, T: 20, Y: 21, U: 22, I: 23, O: 24, P: 25,
  A: 30, S: 31, D: 32, F: 33, G: 34, H: 35, J: 36, K: 37, L: 38,
  Z: 44, X: 45, C: 46, V: 47, B: 48, N: 49, M: 50,
  '1': 2, '2': 3, '3': 4, '4': 5, '5': 6, '6': 7, '7': 8, '8': 9, '9': 10, '0': 11,
};
const UIOHOOK_F: number[] = [59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 87, 88, 91, 92, 93, 99, 100, 101, 102, 103, 104, 105, 106, 107];

/** Returns all keycodes that satisfy a token (modifiers accept left OR right). */
export function uiohookCodes(token: KeyToken): number[] {
  switch (token) {
    case 'Ctrl': return [29, 3613];
    case 'RightCtrl': return [3613];
    case 'Alt': return [56, 3640];
    case 'RightAlt': return [3640];
    case 'Shift': return [42, 54];
    case 'RightShift': return [54];
    case 'Cmd': return [3675, 3676];
    case 'RightCmd': return [3676];
    case 'Space': return [57];
    case 'Escape': return [1];
    case 'Enter': return [28, 3612];
    case 'Tab': return [15];
    case 'Backspace': return [14];
    case 'Insert': return [3666];
    case 'Delete': return [3667];
    case 'CapsLock': return [58];
    case 'Backquote': return [41];
  }
  if (UIOHOOK_LETTERS[token] !== undefined) return [UIOHOOK_LETTERS[token]];
  const f = /^F(\d+)$/.exec(token);
  if (f) {
    const code = UIOHOOK_F[Number(f[1]) - 1];
    if (code) return [code];
  }
  return [];
}

// ---------------- Windows virtual-key codes ----------------
export function winVk(token: KeyToken): number | null {
  switch (token) {
    case 'Ctrl': return 0x11;
    case 'RightCtrl': return 0xa3;
    case 'Alt': return 0x12;
    case 'RightAlt': return 0xa5;
    case 'Shift': return 0x10;
    case 'RightShift': return 0xa1;
    case 'Cmd': return 0x5b;
    case 'RightCmd': return 0x5c;
    case 'Space': return 0x20;
    case 'Escape': return 0x1b;
    case 'Enter': return 0x0d;
    case 'Tab': return 0x09;
    case 'Backspace': return 0x08;
    case 'Insert': return 0x2d;
    case 'Delete': return 0x2e;
    case 'CapsLock': return 0x14;
    case 'Backquote': return 0xc0;
  }
  if (/^[A-Z0-9]$/.test(token)) return token.charCodeAt(0);
  const f = /^F(\d+)$/.exec(token);
  if (f) return 0x6f + Number(f[1]);
  return null;
}

/** Electron globalShortcut accelerator for fallback mode. */
export function toElectronAccelerator(acc: string): string | null {
  const tokens = parseAccelerator(acc);
  if (tokens.length === 0) return null;
  const out = tokens.map((t) => {
    switch (t) {
      case 'Ctrl': case 'RightCtrl': return 'Control';
      case 'Alt': case 'RightAlt': return 'Alt';
      case 'Shift': case 'RightShift': return 'Shift';
      case 'Cmd': case 'RightCmd': return 'Super';
      case 'Backquote': return '`';
      default: return t;
    }
  });
  // globalShortcut needs a non-modifier key
  if (tokens.every((t) => MODIFIER_TOKENS.has(t))) return null;
  return out.join('+');
}
