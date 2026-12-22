import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

/**
 * A persistent, hidden PowerShell process with a small compiled Win32 shim.
 * Spawning PowerShell per request costs 300–800 ms; keeping one warm makes
 * foreground-window queries and synthetic key chords take a few milliseconds.
 *
 * Protocol: one command per line on stdin, one JSON line per reply on stdout.
 *   fg            -> {"app":"Code","path":"C:\\...\\Code.exe","title":"index.ts - VS Code","pid":123}
 *   keys 17,86    -> press VKs in order, release in reverse  -> {"ok":true}
 *   tap 232       -> tap one VK without touching modifiers (Start-menu / Alt-menu mask)
 */
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
# Without this, titles are written in the OEM code page and accents or dashes arrive garbled.
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class VoxWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
  public static string Title(IntPtr h) { var sb = new StringBuilder(1024); GetWindowTextW(h, sb, 1024); return sb.ToString(); }
  static bool IsExtended(byte vk) { return vk == 0x2D || vk == 0x2E || vk == 0x24 || vk == 0x23 || vk == 0x21 || vk == 0x22 || (vk >= 0x25 && vk <= 0x28) || vk == 0xA3 || vk == 0xA5 || vk == 0x5B || vk == 0x5C; }
  public static void Chord(byte[] vks) {
    // release any physically-held modifiers first so they don't leak into the chord
    byte[] mods = new byte[] { 0x10, 0x11, 0x12, 0x5B, 0x5C, 0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5 };
    foreach (var m in mods) { if ((GetAsyncKeyState(m) & 0x8000) != 0 && Array.IndexOf(vks, m) < 0) keybd_event(m, 0, 2u | (IsExtended(m) ? 1u : 0u), UIntPtr.Zero); }
    foreach (var vk in vks) keybd_event(vk, 0, IsExtended(vk) ? 1u : 0u, UIntPtr.Zero);
    System.Threading.Thread.Sleep(8);
    for (int i = vks.Length - 1; i >= 0; i--) keybd_event(vks[i], 0, 2u | (IsExtended(vks[i]) ? 1u : 0u), UIntPtr.Zero);
  }
  public static void Tap(byte vk) { keybd_event(vk, 0, 0u, UIntPtr.Zero); keybd_event(vk, 0, 2u, UIntPtr.Zero); }
}
"@
[Console]::Out.WriteLine('{"ready":true}')
[Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  try {
    if ($line -eq 'fg') {
      $h = [VoxWin]::GetForegroundWindow()
      $procId = [uint32]0
      [void][VoxWin]::GetWindowThreadProcessId($h, [ref]$procId)
      $name = ''; $exe = ''
      try { $p = Get-Process -Id $procId; $name = $p.ProcessName; $exe = $p.Path } catch {}
      $o = [ordered]@{ app = $name; path = $exe; title = [VoxWin]::Title($h); pid = $procId }
      [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress))
    } elseif ($line.StartsWith('keys ')) {
      $vks = [byte[]]($line.Substring(5).Split(',') | ForEach-Object { [byte][int]$_ })
      [VoxWin]::Chord($vks)
      [Console]::Out.WriteLine('{"ok":true}')
    } elseif ($line.StartsWith('tap ')) {
      [VoxWin]::Tap([byte][int]$line.Substring(4))
      [Console]::Out.WriteLine('{"ok":true}')
    } else {
      [Console]::Out.WriteLine('{"error":"unknown command"}')
    }
  } catch {
    [Console]::Out.WriteLine((@{ error = $_.Exception.Message } | ConvertTo-Json -Compress))
  }
  [Console]::Out.Flush()
}
`;

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

class WinHelper {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buffer = '';
  private queue: Pending[] = [];
  private ready: Promise<void> | null = null;

  private ensure(): Promise<void> {
    if (this.proc && this.ready) return this.ready;
    const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
    const proc = spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true },
    );
    this.proc = proc;
    this.buffer = '';
    this.ready = new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('PowerShell helper start timeout')), 15_000);
      this.queue.push({
        resolve: () => {
          clearTimeout(t);
          resolve();
        },
        reject: (e) => {
          clearTimeout(t);
          reject(e);
        },
        timer: t,
      });
    });
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let idx: number;
      while ((idx = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (!line.startsWith('{')) continue;
        const p = this.queue.shift();
        if (!p) continue;
        clearTimeout(p.timer);
        try {
          p.resolve(JSON.parse(line));
        } catch (e) {
          p.reject(e as Error);
        }
      }
    });
    proc.stderr.on('data', () => {
      /* swallow noise; errors come back as JSON */
    });
    const gone = (reason: string) => {
      if (this.proc !== proc) return;
      this.proc = null;
      this.ready = null;
      this.rejectAll(reason);
    };
    proc.on('exit', () => gone('PowerShell helper exited'));
    // Unhandled 'error' events (failed spawn, broken pipe) would crash the whole app.
    proc.on('error', (e) => gone(`PowerShell helper failed: ${e.message}`));
    proc.stdin.on('error', (e) => gone(`PowerShell helper pipe failed: ${e.message}`));
    this.ready.catch(() => this.dispose());
    return this.ready;
  }

  async send<T>(cmd: string, timeoutMs = 1500): Promise<T> {
    await this.ensure();
    const proc = this.proc;
    if (!proc) throw new Error('PowerShell helper unavailable');
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = this.queue.findIndex((q) => q.timer === timer);
        if (i >= 0) this.queue.splice(i, 1);
        reject(new Error(`helper timeout: ${cmd}`));
        // a desynced pipe is worse than a cold start — recycle the helper
        this.dispose();
      }, timeoutMs);
      this.queue.push({ resolve: resolve as (v: unknown) => void, reject, timer });
      proc.stdin.write(`${cmd}\n`);
    });
  }

  warm() {
    this.ensure().catch(() => undefined);
  }

  private rejectAll(reason: string) {
    for (const p of this.queue.splice(0)) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
  }

  dispose() {
    const p = this.proc;
    this.proc = null;
    this.ready = null;
    this.rejectAll('PowerShell helper disposed');
    try {
      p?.stdin.end();
      p?.kill();
    } catch {
      /* noop */
    }
  }
}

export const winHelper = new WinHelper();
