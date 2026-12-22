import { execFile } from 'node:child_process';
import fs from 'node:fs';
import type { ActiveWindowInfo, AppCategory, StyleId, StyleRules } from '../shared/types';
import { winHelper } from './winHelper';

export interface RawWindow {
  app_name: string;
  window_title: string;
  exe_path: string;
}

const CACHE_MS = 250;
/** Overall limit, including a cold PowerShell start, so detection never holds up a dictation. */
const DETECT_TIMEOUT_MS = 1500;
let cache: { at: number; value: RawWindow } | null = null;

function run(cmd: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      resolve(err ? '' : String(stdout).trim());
    });
  });
}

async function detectWindows(): Promise<RawWindow> {
  const r = await winHelper.send<{ app?: string; title?: string; path?: string; error?: string }>('fg', 1200);
  if (r.error) throw new Error(r.error);
  return { app_name: r.app ?? '', window_title: r.title ?? '', exe_path: r.path ?? '' };
}

async function detectMac(): Promise<RawWindow> {
  const script = `
    tell application "System Events"
      set p to first application process whose frontmost is true
      set appName to name of p
      set winTitle to ""
      try
        set winTitle to name of front window of p
      end try
    end tell
    return appName & "\n" & winTitle`;
  const out = await run('osascript', ['-e', script], 1200);
  const [app_name = '', window_title = ''] = out.split('\n');
  return { app_name, window_title, exe_path: '' };
}

async function detectLinux(): Promise<RawWindow> {
  const title = await run('xdotool', ['getactivewindow', 'getwindowname'], 800);
  const pid = await run('xdotool', ['getactivewindow', 'getwindowpid'], 800);
  let app_name = '';
  if (pid) {
    try {
      app_name = fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
    } catch {
      /* ignore */
    }
  }
  return { app_name, window_title: title, exe_path: '' };
}

/** Raw foreground-window info. Never throws; falls back to empty values quickly. */
export async function getForegroundWindow(): Promise<RawWindow> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  let value: RawWindow = { app_name: '', window_title: '', exe_path: '' };
  try {
    const detect = process.platform === 'win32' ? detectWindows() : process.platform === 'darwin' ? detectMac() : detectLinux();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), DETECT_TIMEOUT_MS);
    });
    value = await Promise.race([detect, timeout]).finally(() => clearTimeout(timer));
  } catch (err) {
    console.warn('[activeWindow] detection failed:', (err as Error).message);
  }
  cache = { at: Date.now(), value };
  return value;
}

export function warmActiveWindow() {
  if (process.platform === 'win32') winHelper.warm();
}

// ------------------------------------------------------------------------------------
// Category mapping (Wispr-style app buckets)
// ------------------------------------------------------------------------------------

/** Browser/web-app title hints, checked first because browsers host many categories. */
const TITLE_RULES: [RegExp, AppCategory][] = [
  [/\b(gmail|inbox|outlook|proton ?mail|superhuman|fastmail|hey\.com|yahoo mail|zoho mail)\b/i, 'email'],
  [/\b(slack|microsoft teams|google chat|linear|jira|asana|clickup|basecamp|mattermost|notion)\b/i, 'work_messaging'],
  [/\b(whatsapp|telegram|messenger|signal|discord|instagram|imessage)\b/i, 'personal_messaging'],
  [/\b(chatgpt|claude|gemini|perplexity|copilot|grok|deepseek|mistral le chat|poe)\b/i, 'ai_terminal'],
  [/\b(github|gitlab|bitbucket|codesandbox|stackblitz|replit|codepen)\b/i, 'code'],
];

const APP_RULES: [RegExp, AppCategory][] = [
  [/^(outlook|olk|thunderbird|mail|airmail|spark|mailspring|superhuman|hey|canary mail|postbox|em client|mailbird)$/i, 'email'],
  [/^(slack|teams|ms-teams|msteams|mattermost|zoom|webex|ringcentral|linear|discord ptb|element|rocket\.chat|lark|feishu)$/i, 'work_messaging'],
  [/^(whatsapp|telegram|signal|messenger|messages|discord|viber|line|wechat|skype)$/i, 'personal_messaging'],
  [/^(windowsterminal|wt|cmd|powershell|pwsh|conhost|terminal|iterm2|iterm|warp|alacritty|wezterm|wezterm-gui|kitty|hyper|tabby|ghostty|gnome-terminal|konsole|xterm|chatgpt|claude|ollama|lm studio)$/i, 'ai_terminal'],
  [/^(code|code - insiders|cursor|windsurf|zed|idea64|idea|pycharm64|pycharm|webstorm64|webstorm|clion64|goland64|rider64|phpstorm64|rubymine64|datagrip64|studio64|android studio|sublime_text|sublime text|notepad\+\+|devenv|xcode|nvim|vim|gvim|emacs|atom|fleet|positron|trae|kiro|void)$/i, 'code'],
];

export function categorize(win: RawWindow): AppCategory {
  const title = win.window_title || '';
  for (const [re, cat] of TITLE_RULES) if (re.test(title)) return cat;
  const name = (win.app_name || '').replace(/\.exe$/i, '').trim();
  for (const [re, cat] of APP_RULES) if (re.test(name)) return cat;
  // IDE-ish titles in unknown hosts
  if (/\.(ts|tsx|js|jsx|py|rs|go|java|cs|cpp|c|h|rb|php|swift|kt)\b.*[-—]/.test(title)) return 'code';
  return 'other';
}

export function defaultPasteChord(win: RawWindow): string {
  const isMac = process.platform === 'darwin';
  if (isMac) return 'Cmd+V';
  const name = (win.app_name || '').toLowerCase();
  if (process.platform === 'win32' && (name === 'windowsterminal' || name === 'wt')) return 'Ctrl+Shift+V';
  if (process.platform === 'linux' && /terminal|konsole|kitty|alacritty|wezterm|xterm|tilix|ghostty/.test(name))
    return 'Ctrl+Shift+V';
  return 'Ctrl+V';
}

export function resolveContext(win: RawWindow, rules: StyleRules): ActiveWindowInfo {
  let category = categorize(win);
  let style: StyleId | undefined;
  let pasteChord = defaultPasteChord(win);
  const hay = `${win.app_name}\n${win.window_title}`.toLowerCase();
  for (const o of rules.appOverrides) {
    if (!o.match?.trim() || !hay.includes(o.match.trim().toLowerCase())) continue;
    if (o.category) category = o.category;
    if (o.style) style = o.style;
    if (o.pasteChord) pasteChord = o.pasteChord;
  }
  return {
    app_name: win.app_name,
    window_title: win.window_title,
    category,
    style: style ?? rules.categories[category] ?? 'formal',
    pasteChord,
  };
}
