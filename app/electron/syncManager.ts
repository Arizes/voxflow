import { safeStorage, shell } from 'electron';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { SyncStatus } from '../shared/types';
import type { DataStore } from './store';
import { merge, track, type Tables } from './syncData';

interface Session {
  project: string;
  id: string;
  email: string;
  access_token: string;
  refresh_token: string;
  expires_at: number;
}
const redirect = 'http://127.0.0.1:18422/auth/callback';
function authorize(project: string, challenge: string, provider: 'github' | 'google' = 'github') {
  const url = new URL('/auth/v1/authorize', project);
  url.search = new URLSearchParams({ provider, redirect_to: redirect,
    code_challenge: challenge, code_challenge_method: 'S256' }).toString();
  return new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const callback = new URL(req.url ?? '/', redirect);
      if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:18422' || callback.pathname !== '/auth/callback') {
        res.writeHead(404).end();
        return;
      }
      const code = callback.searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', Connection: 'close' });
      res.end(code ? 'Return to VoxFlow to finish signing in.' : 'No authorization code. Return to VoxFlow and try again.');
      if (code) resolve(code);
      else reject(new Error(`${provider === 'github' ? 'GitHub' : 'Google'} sign-in cancelled or missing PKCE code.`));
      close();
    });
    function close() {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
    }
    const timer = setTimeout(() => { close(); reject(new Error('Sign-in timed out. Check the redirect URL.')); }, 180000);
    server.once('error', () => { close(); reject(new Error('Cannot start sign-in on port 18422.')); });
    server.listen(18422, '127.0.0.1', () => {
      void shell.openExternal(url.href).catch(() => { close(); reject(new Error('Cannot open the browser.')); });
    });
  });
}

export class SyncManager {
  private session?: Session;
  private busy = false;
  private error: string | null = null;
  private timer?: NodeJS.Timeout;
  private revision = 0;
  private applying = false;
  private failures = 0;
  private readonly file: string;

  constructor(private store: DataStore) {
    this.file = store.path + '.session';
    try {
      this.session = JSON.parse(safeStorage.decryptString(readFileSync(this.file)));
    } catch { this.session = undefined; }
    if (!this.session || this.session.project !== this.config.supabaseUrl || !this.config.enabled) {
      this.session = undefined;
      if (this.config.userEmail || this.config.enabled) this.clear();
    }
    let previous = track(store.get());
    store.on('changed', () => {
      previous = track(store.get(), this.applying ? undefined : previous);
      if (!this.applying) {
        this.revision++;
        this.schedule();
      }
    });
    this.schedule();
  }

  private get config() { return this.store.settings.sync!; }
  getStatus(): SyncStatus { return { email: this.session?.email ?? null, busy: this.busy, error: this.error }; }

  private schedule(delay = 1800) {
    clearTimeout(this.timer);
    if (!this.session || !this.config.autoSync || !this.config.enabled) return;
    this.timer = setTimeout(() => {
      if (this.busy) this.schedule();
      else void this.syncNow().then(() => {
        // Retry quietly after a network failure instead of waiting for the next edit.
        this.failures = this.error ? this.failures + 1 : 0;
        if (this.error) this.schedule(Math.min(900_000, 15_000 * 2 ** this.failures));
      });
    }, delay);
  }

  private save(s: Session) {
    const bytes = safeStorage.encryptString(JSON.stringify(s));
    writeFileSync(this.file + '.tmp', bytes, { mode: 0o600 });
    renameSync(this.file + '.tmp', this.file);
    this.session = s;
  }

  private clear() {
    this.session = undefined;
    rmSync(this.file, { force: true });
    this.store.updateSettings({ sync: { ...this.config, enabled: false, userEmail: null, lastSyncedAt: null } });
  }

  private async run(task: () => Promise<void>) {
    if (this.busy) return this.getStatus();
    this.busy = true;
    this.error = null;
    try { await task(); }
    catch (e) { this.error = e instanceof Error ? e.message : 'Sync failed. Try again.'; }
    finally { this.busy = false; }
    return this.getStatus();
  }

  private async request(project: string, path: string, token?: string, body?: unknown, headers = {}) {
    if (project !== this.config.supabaseUrl) throw new Error('Project changed. Sign in again.');
    const res = await fetch(project + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { apikey: this.config.supabaseAnonKey, 'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error('Supabase returned HTTP ' + res.status + (res.status === 401 ? '. Sign in again.' : '. Check your project and schema.'));
    return res.status === 204 || res.status === 201 ? null : res.json();
  }

  signInWithGitHub() {
    return this.signIn('github');
  }

  signInWithGoogle() {
    return this.signIn('google');
  }

  signIn(provider: 'github' | 'google' = 'github') {
    return this.run(async () => {
      const project = this.config.supabaseUrl;
      if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(project) || !this.config.supabaseAnonKey)
        throw new Error('Enter your HTTPS project URL and anon key.');
      if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text'))
        throw new Error('Unlock your system key store first.');
      const verifier = randomBytes(48).toString('base64url');
      const code = await authorize(project, createHash('sha256').update(verifier).digest('base64url'), provider);
      const tokens = await this.request(project, '/auth/v1/token?grant_type=pkce', undefined, { auth_code: code, code_verifier: verifier });
      const user = await this.request(project, '/auth/v1/user', tokens.access_token);
      const owner = project + '/' + user.id;
      const meta = this.store.get().syncMeta!;
      if (meta.owner && meta.owner !== owner) throw new Error('This local library belongs to another account. Sign in with the original account.');
      if (!user.email || !user.id || !tokens.refresh_token) throw new Error('Incomplete sign-in session. Try again.');
      this.save({ project, id: user.id, email: user.email, access_token: tokens.access_token,
        refresh_token: tokens.refresh_token, expires_at: tokens.expires_at ?? Date.now()/1000 + tokens.expires_in });
      meta.owner = owner;
      this.store.updateSettings({ sync: { ...this.config, enabled: true, userEmail: user.email } });
    });
  }

  signOut() {
    return this.run(async () => {
      const s = this.session;
      this.clear();
      if (s) await this.request(s.project, '/auth/v1/logout?scope=local', s.access_token, {}).catch(() => {});
    });
  }

  syncNow() {
    return this.run(async () => {
      let s = this.session;
      if (!s || !this.config.enabled) throw new Error('Sign in first.');
      if (s.expires_at < Date.now()/1000 + 90) {
        const t = await this.request(s.project, '/auth/v1/token?grant_type=refresh_token', undefined, { refresh_token: s.refresh_token });
        s = { ...s, access_token: t.access_token, refresh_token: t.refresh_token, expires_at: t.expires_at ?? Date.now()/1000 + t.expires_in };
        this.save(s);
      }
      const { project, access_token: token, id } = s;
      const tables: Tables = {};
      const keys: Record<string,string> = { dictionary:'id', snippets:'id', history:'id', daily_stats:'day', preferences:'user_id' };
      await Promise.all(Object.entries(keys).map(async ([name,key]) => {
        const rows = tables[name] = [] as Tables[string];
        if (name === 'history' && this.store.settings.historyRetentionDays === -1) return;
        for (;;) {
          const query = '?user_id=eq.' + encodeURIComponent(id) + '&order=' + key + '&limit=500&offset=' + rows.length;
          const cutoff = new Date(Date.now() - 398 * 86400000).toISOString().slice(0,10);
          const filter = name === 'daily_stats' ? '&day=gte.' + cutoff : '';
          const page = await this.request(project, '/rest/v1/voxflow_' + name + query + filter, token);
          rows.push(...page);
          if (page.length < 500) break;
        }
      }));
      const revision = this.revision;
      const data = structuredClone(this.store.get());
      const writes = merge(data, tables);
      for (const [name, rows] of Object.entries(writes)) {
        const conflict = name === 'preferences' ? 'user_id' : 'user_id,' + keys[name];
        for (let i=0; i<rows.length; i+=200) {
          await this.request(project, '/rest/v1/voxflow_' + name + '?on_conflict=' + conflict, token,
            rows.slice(i,i+200).map(row => ({ ...row, user_id: id })), { Prefer: 'resolution=merge-duplicates,return=minimal' });
        }
      }
      if (this.revision !== revision) {
        this.schedule();
        if (this.config.autoSync) return;
        throw new Error('Local edits arrived during sync. Sync again to finish.');
      }
      data.settings.sync!.lastSyncedAt = new Date().toISOString();
      this.applying = true;
      try { this.store.applySync(data); } finally { this.applying = false; }
    });
  }
}
