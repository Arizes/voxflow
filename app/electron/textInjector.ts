import { clipboard, ClipboardItem, Notification } from 'electron';
import { sendChord } from './keySender';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isMac = process.platform === 'darwin';

export interface InjectOptions {
  pasteChord?: string;
  pressEnter?: boolean;
  restoreClipboard?: boolean;
  restoreDelayMs?: number;
}

export interface InjectResult {
  ok: boolean;
  error?: string;
}

type ClipboardSnapshot = { items: Electron.ClipboardItem[] };
type PendingRestore = { snapshot: ClipboardSnapshot; text: string; timer: NodeJS.Timeout };

/** Materializes every clipboard entry/format so it survives being overwritten. */
async function snapshotClipboard(): Promise<ClipboardSnapshot> {
  try {
    const live = await clipboard.read();
    const items: Electron.ClipboardItem[] = [];
    for (const item of live) {
      const payload: Record<string, string | Blob | Electron.ClipboardBookmark> = {};
      for (const type of item.types) {
        try {
          payload[type] = await item.getType(type);
        } catch {
          /* format vanished or unreadable — skip */
        }
      }
      if (Object.keys(payload).length) items.push(new ClipboardItem(payload));
    }
    return { items };
  } catch {
    return { items: [] };
  }
}

async function restoreSnapshot(s: ClipboardSnapshot) {
  try {
    if (s.items.length === 0) clipboard.clear();
    else await clipboard.write(s.items);
  } catch (err) {
    console.warn('[injector] clipboard restore failed:', (err as Error).message);
  }
}

/**
 * Clipboard-safe text injection:
 *  1. snapshot the user's clipboard,
 *  2. put our text on the clipboard,
 *  3. send the per-app paste chord to the focused app (we never take focus),
 *  4. restore the previous clipboard after a settle delay — but only if the
 *     clipboard still holds our text (the user may have copied something meanwhile).
 */
export class TextInjector {
  private lastTranscript: string | null = null;
  private busy: Promise<unknown> = Promise.resolve();
  private pending: PendingRestore | null = null;

  getLast() {
    return this.lastTranscript;
  }

  setLast(text: string | null) {
    this.lastTranscript = text;
  }

  inject(text: string, opts: InjectOptions = {}): Promise<InjectResult> {
    // serialize injections so two quick dictations never interleave clipboard state
    return this.enqueue(() => this.doInject(text, opts));
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.busy.then(task);
    this.busy = run.catch(() => undefined);
    return run;
  }

  /**
   * The user's own clipboard. While a restore is still pending the clipboard holds our
   * previous transcript, so hand over the snapshot taken before it instead.
   */
  private async takeSnapshot(): Promise<ClipboardSnapshot> {
    const p = this.pending;
    if (!p) return snapshotClipboard();
    clearTimeout(p.timer);
    this.pending = null;
    return (await clipboard.readText()) === p.text ? p.snapshot : snapshotClipboard();
  }

  private restoreLater(snapshot: ClipboardSnapshot, text: string, delay: number) {
    const timer = setTimeout(() => {
      void this.enqueue(async () => {
        if (this.pending?.timer !== timer) return; // a newer injection took over this snapshot
        this.pending = null;
        // only restore if the clipboard still holds our text (user didn't copy something new)
        if ((await clipboard.readText()) === text) await restoreSnapshot(snapshot);
      }).catch(() => undefined);
    }, delay);
    this.pending = { snapshot, text, timer };
  }

  private async doInject(text: string, opts: InjectOptions): Promise<InjectResult> {
    if (!text) return { ok: true };
    this.lastTranscript = text;
    const restore = opts.restoreClipboard ?? true;
    try {
      const snapshot = restore ? await this.takeSnapshot() : null;
      await clipboard.writeText(text);
      await sleep(30);
      const chord = opts.pasteChord || (isMac ? 'Cmd+V' : 'Ctrl+V');
      const pasted = await sendChord(chord);
      if (!pasted) throw new Error(`Could not send ${chord} to the active app`);
      if (opts.pressEnter) {
        await sleep(60);
        await sendChord('Enter');
      }
      if (snapshot) this.restoreLater(snapshot, text, Math.max(150, opts.restoreDelayMs ?? 450));
      return { ok: true };
    } catch (err) {
      // leave the text on the clipboard so the user can paste manually
      await clipboard.writeText(text).catch(() => undefined);
      const message = (err as Error).message;
      this.notifyFallback(text);
      return { ok: false, error: message };
    }
  }

  /** Copies the currently selected text in the focused app (used by Command Mode). */
  captureSelection(): Promise<string> {
    return this.enqueue(() => this.doCaptureSelection());
  }

  private async doCaptureSelection(): Promise<string> {
    const snapshot = await this.takeSnapshot();
    const sentinel = `__voxflow_sel_${Date.now()}__`;
    try {
      await clipboard.writeText(sentinel);
      const ok = await sendChord(isMac ? 'Cmd+C' : 'Ctrl+C');
      if (!ok) return '';
      for (let i = 0; i < 8; i++) {
        await sleep(25);
        const t = await clipboard.readText();
        if (t !== sentinel) return t;
      }
      return '';
    } finally {
      await restoreSnapshot(snapshot);
    }
  }

  async pasteLast(opts: InjectOptions = {}): Promise<boolean> {
    if (!this.lastTranscript) return false;
    const r = await this.inject(this.lastTranscript, opts);
    return r.ok;
  }

  private notifyFallback(text: string) {
    if (!Notification.isSupported()) return;
    new Notification({
      title: 'VoxFlow — copied to clipboard',
      body: `Couldn't paste automatically. Press ${isMac ? '⌘V' : 'Ctrl+V'} to paste: "${text.slice(0, 80)}${text.length > 80 ? '…' : ''}"`,
      silent: true,
    }).show();
  }
}
