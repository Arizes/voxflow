import { app } from 'electron';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import {
  ENGINE_PORT_DEFAULT,
  type EngineEvent,
  type EngineHealth,
  type EngineRequestResult,
  type EngineStatus,
} from '../shared/types';

const PORT = Number(process.env.VOXFLOW_PORT) || ENGINE_PORT_DEFAULT;
const HOST = '127.0.0.1';
export const ENGINE_BASE_URL = `http://${HOST}:${PORT}`;
const WS_URL = `ws://${HOST}:${PORT}/ws/events`;

const STARTUP_TIMEOUT_MS = 90_000;
const HEALTH_INTERVAL_MS = 4_000;
const MAX_RESTARTS = 5;
const RESTART_WINDOW_MS = 120_000;
const STARTUP_POLL_MS = 100;
/** A busy engine can miss one health check; only react when it stays silent. */
const MAX_MISSED_HEALTH = 3;

const isWin = process.platform === 'win32';

/** FastAPI sends `detail` as a string, or as a list of issues for validation errors. */
function errorDetail(data: unknown): string {
  if (typeof data === 'string') return data;
  const detail = (data as { detail?: unknown } | null | undefined)?.detail;
  if (typeof detail === 'string') return detail;
  if (!Array.isArray(detail)) return '';
  return detail
    .map((d: { loc?: unknown[]; msg?: string }) => [d.loc?.slice(1).join('.'), d.msg].filter(Boolean).join(': '))
    .join('; ');
}

/**
 * Owns the Python AI engine sidecar: discovers an already-running engine, otherwise spawns it,
 * watches health, restarts on crash and keeps a WebSocket open for live events.
 */
export class EngineManager extends EventEmitter {
  private child: ChildProcess | null = null;
  private ws: WebSocket | null = null;
  private wsTimer: NodeJS.Timeout | null = null;
  private healthTimer: NodeJS.Timeout | null = null;
  private restartTimer: NodeJS.Timeout | null = null;
  private missedHealth = 0;
  private stopping = false;
  private restartTimes: number[] = [];
  private logTail: string[] = [];
  private status: EngineStatus = {
    connection: 'offline',
    managed: false,
    wsConnected: false,
    health: null,
    message: 'Not started',
    baseUrl: ENGINE_BASE_URL,
    restarts: 0,
  };

  getStatus(): EngineStatus {
    return { ...this.status };
  }

  private setStatus(patch: Partial<EngineStatus>) {
    const next = { ...this.status, ...patch };
    const changed = JSON.stringify(next) !== JSON.stringify(this.status);
    this.status = next;
    if (changed) this.emit('status', this.getStatus());
  }

  // ---------------- HTTP ----------------

  async request<T = unknown>(
    method: 'GET' | 'POST' | 'DELETE',
    urlPath: string,
    body?: unknown,
    timeoutMs = 30_000,
  ): Promise<EngineRequestResult<T>> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${ENGINE_BASE_URL}${urlPath}`, {
        method,
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      const text = await res.text();
      let data: unknown = undefined;
      try {
        data = text ? JSON.parse(text) : undefined;
      } catch {
        data = text;
      }
      if (!res.ok) {
        const error = errorDetail(data) || `Engine error ${res.status} ${res.statusText}`.trim();
        return { ok: false, status: res.status, data: data as T, error };
      }
      return { ok: true, status: res.status, data: data as T };
    } catch (err) {
      const aborted = (err as Error).name === 'AbortError';
      return {
        ok: false,
        status: 0,
        error: aborted ? `Engine request timed out (${urlPath})` : `Engine unreachable: ${(err as Error).message}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async checkHealth(timeoutMs = 1500): Promise<EngineHealth | null> {
    const r = await this.request<EngineHealth>('GET', '/health', undefined, timeoutMs);
    return r.ok && r.data ? r.data : null;
  }

  // ---------------- lifecycle ----------------

  async start() {
    this.stopping = false;
    this.setStatus({ connection: 'starting', message: 'Looking for VoxFlow engine…' });
    const existing = await this.checkHealth();
    if (existing) {
      this.setStatus({ connection: 'connected', managed: false, health: existing, message: 'Connected to running engine' });
    } else {
      await this.spawnEngine();
    }
    this.connectWs();
    this.startHealthLoop();
  }

  async restart() {
    this.restartTimes = [];
    this.clearRestartTimer();
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.healthTimer = null;
    this.killChild();
    this.disconnectWs();
    await new Promise((r) => setTimeout(r, 400));
    await this.start();
    return this.getStatus();
  }

  stop() {
    this.stopping = true;
    this.clearRestartTimer();
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.healthTimer = null;
    this.disconnectWs();
    this.killChild();
  }

  private clearRestartTimer() {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
  }

  private engineDir(): string | null {
    const candidates = [
      process.env.VOXFLOW_ENGINE_DIR,
      app.isPackaged ? path.join(process.resourcesPath, 'engine') : undefined,
      path.resolve(app.getAppPath(), '..', 'engine'),
      path.resolve(process.cwd(), '..', 'engine'),
      path.resolve(process.cwd(), 'engine'),
    ].filter((p): p is string => !!p);
    return candidates.find((p) => fs.existsSync(path.join(p, 'main.py'))) ?? null;
  }

  /**
   * Interpreters to try, best first. A packaged build ships `resources/engine` without its
   * `.venv`, so besides the engine's own venv we also look at a shared user-level venv, an
   * optional pointer file next to the resources, and the source checkout's venv.
   */
  private pythonCandidates(engineDir: string): string[] {
    const venvPython = (root: string) =>
      isWin ? path.join(root, 'Scripts', 'python.exe') : path.join(root, 'bin', 'python');
    const home = app.getPath('home');

    const pointer: string[] = [];
    for (const file of [
      app.isPackaged ? path.join(process.resourcesPath, 'engine-python.txt') : undefined,
      path.join(path.dirname(app.getPath('exe')), 'engine-python.txt'),
    ]) {
      if (!file) continue;
      try {
        const p = fs.readFileSync(file, 'utf8').trim();
        if (p) pointer.push(p);
      } catch {
        /* no pointer file */
      }
    }

    const candidates = [
      process.env.VOXFLOW_PYTHON,
      venvPython(path.join(engineDir, '.venv')),
      venvPython(path.join(engineDir, 'venv')),
      venvPython(path.join(home, '.voxflow', '.venv')),
      ...pointer,
      venvPython(path.join(home, 'Downloads', 'dev projects', 'voxflow', 'engine', '.venv')),
    ].filter((p): p is string => !!p);

    const list: string[] = [];
    for (const p of candidates) {
      // VOXFLOW_PYTHON may be a bare command on PATH; everything else must exist on disk.
      const ok = p === process.env.VOXFLOW_PYTHON ? true : fs.existsSync(p);
      if (ok && !list.includes(p)) list.push(p);
    }
    if (list.length > 0) return list;
    for (const sys of isWin ? ['python', 'py', 'python3'] : ['python3', 'python']) {
      const probe = spawnSync(sys, ['--version'], { timeout: 4000, windowsHide: true });
      if (probe.status === 0) list.push(sys);
    }
    return list;
  }

  private async spawnEngine() {
    const dir = this.engineDir();
    if (!dir) {
      this.setStatus({
        connection: 'offline',
        managed: false,
        message: 'Engine folder not found (expected ../engine/main.py). Start the engine manually.',
      });
      return;
    }
    const pythons = this.pythonCandidates(dir);
    if (pythons.length === 0) {
      this.setStatus({ connection: 'error', message: 'No Python interpreter found. Create engine/.venv first.' });
      return;
    }
    const python = pythons[0];
    this.setStatus({ connection: 'starting', managed: true, message: `Starting engine (${path.basename(python)})…` });
    this.logTail = [];

    const child = spawn(python, ['-u', 'main.py'], {
      cwd: dir,
      env: { ...process.env, VOXFLOW_PORT: String(PORT), PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child = child;
    const onData = (buf: Buffer) => {
      const lines = buf.toString('utf8').split(/\r?\n/).filter(Boolean);
      for (const l of lines) {
        this.logTail.push(l);
        if (process.env.VOXFLOW_DEV) console.log(`[engine] ${l}`);
      }
      if (this.logTail.length > 60) this.logTail.splice(0, this.logTail.length - 60);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (err) => {
      // a failed spawn never emits 'exit', so stop waiting for it here
      if (this.child !== child) return;
      this.child = null;
      this.setStatus({ connection: 'error', message: `Failed to spawn engine: ${err.message}` });
    });
    child.on('exit', (code, signal) => {
      if (this.child !== child) return; // replaced or killed on purpose
      this.child = null;
      if (this.stopping) return;
      const tail = this.logTail.slice(-3).join(' | ');
      this.setStatus({
        connection: 'error',
        health: null,
        message: `Engine exited (${signal ?? code})${tail ? `: ${tail}` : ''}`,
      });
      this.scheduleRestart();
    });

    const deadline = Date.now() + STARTUP_TIMEOUT_MS;
    while (Date.now() < deadline && this.child === child && !this.stopping) {
      const h = await this.checkHealth(1200);
      if (h) {
        this.setStatus({ connection: 'connected', health: h, message: 'Engine ready' });
        return;
      }
      await new Promise((r) => setTimeout(r, STARTUP_POLL_MS));
    }
    if (this.child === child && this.status.connection !== 'connected') {
      this.setStatus({ connection: 'error', message: 'Engine did not become healthy in time' });
    }
  }

  private scheduleRestart() {
    const now = Date.now();
    this.restartTimes = this.restartTimes.filter((t) => now - t < RESTART_WINDOW_MS);
    if (this.restartTimes.length >= MAX_RESTARTS) {
      this.setStatus({ connection: 'error', message: 'Engine keeps crashing — restart paused. Check engine logs.' });
      return;
    }
    this.restartTimes.push(now);
    const delay = 1000 * 2 ** (this.restartTimes.length - 1);
    this.setStatus({ restarts: this.status.restarts + 1 });
    this.clearRestartTimer();
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (!this.stopping && !this.child) void this.spawnEngine();
    }, delay);
  }

  private killChild() {
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null) return;
    try {
      if (isWin && child.pid) {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 4000 });
      } else {
        child.kill('SIGTERM');
        setTimeout(() => {
          if (child.exitCode === null) child.kill('SIGKILL');
        }, 2500).unref();
      }
    } catch (err) {
      console.error('[engine] kill failed', err);
    }
  }

  private startHealthLoop() {
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.healthTimer = setInterval(async () => {
      if (this.stopping) return;
      const h = await this.checkHealth(2000);
      if (h) {
        this.missedHealth = 0;
        this.setStatus({ connection: 'connected', health: h, message: this.status.managed ? 'Engine ready' : 'Connected to running engine' });
        if (!this.ws) this.connectWs();
      } else if (this.status.connection === 'connected') {
        if (++this.missedHealth < MAX_MISSED_HEALTH) return;
        this.missedHealth = 0;
        this.setStatus({ connection: this.child ? 'starting' : 'offline', health: null, message: 'Engine not responding' });
        if (!this.child && this.status.managed) this.scheduleRestart();
        else if (!this.child && !this.status.managed) {
          // external engine disappeared — try to take over
          void this.spawnEngine();
        }
      } else if (this.status.connection === 'offline' && !this.child) {
        // engine might have been started manually in the meantime
        const again = await this.checkHealth(800);
        if (again) this.setStatus({ connection: 'connected', health: again, managed: false, message: 'Connected to running engine' });
      }
    }, HEALTH_INTERVAL_MS);
  }

  /** Refresh health immediately (e.g. after model load). */
  async refreshHealth() {
    const h = await this.checkHealth(2000);
    if (h) this.setStatus({ connection: 'connected', health: h });
    return this.getStatus();
  }

  // ---------------- WebSocket ----------------

  private connectWs() {
    if (this.stopping || this.ws) return;
    if (this.wsTimer) clearTimeout(this.wsTimer);
    const ws = new WebSocket(WS_URL, { handshakeTimeout: 3000 });
    this.ws = ws;
    ws.on('open', () => this.setStatus({ wsConnected: true }));
    ws.on('message', (raw) => {
      try {
        const evt = JSON.parse(raw.toString()) as EngineEvent;
        if (evt && typeof evt === 'object' && 'type' in evt) this.emit('event', evt);
      } catch {
        /* ignore malformed */
      }
    });
    const retry = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.setStatus({ wsConnected: false });
      if (!this.stopping) this.wsTimer = setTimeout(() => this.connectWs(), 1500);
    };
    ws.on('close', retry);
    ws.on('error', () => {
      try {
        ws.terminate();
      } catch {
        /* noop */
      }
      retry();
    });
  }

  private disconnectWs() {
    if (this.wsTimer) clearTimeout(this.wsTimer);
    this.wsTimer = null;
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.terminate();
    } catch {
      /* noop */
    }
    this.setStatus({ wsConnected: false });
  }
}
