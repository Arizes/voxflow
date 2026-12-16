import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Settings, SyncStatus } from '../../shared/types';
import { vf } from '../lib/bridge';
import { Badge, Button, Card, CardHeader, Field, Input, Toggle } from './ui';

export function AccountSync({ config }: { config: NonNullable<Settings['sync']> }) {
  const [url,setUrl] = useState(config.supabaseUrl);
  const [key,setKey] = useState(config.supabaseAnonKey);
  const [status,setStatus] = useState<SyncStatus>({ email:config.userEmail ?? null, busy:false, error:null });
  const [pending,setPending] = useState(false);
  useEffect(() => {
    const check = () => void vf().sync.getStatus().then(setStatus);
    check();
    const timer = setInterval(check, 3000);
    return () => clearInterval(timer);
  }, []);
  async function run(action:'signInWithGitHub'|'signInWithGoogle'|'signOut'|'syncNow') {
    setPending(true);
    try {
      if (action === 'signInWithGitHub' || action === 'signInWithGoogle') await vf().data.updateSettings({ sync: {
        ...config, supabaseUrl:url.trim().replace(/\/+$/, ''), supabaseAnonKey:key.trim(),
      } });
      setStatus(await vf().sync[action]());
    } catch { setStatus({ ...status, error:'Could not reach the desktop app. Try again.' }); }
    finally { setPending(false); }
  }
  const busy = pending || status.busy;
  return <Card className="bg-[#1d1d1d]">
    <CardHeader title="Account & Cross-Device Sync" icon={<RefreshCw className="size-4" />}
      description="Sync your dictionary, snippets, saved history, writing preferences and daily stats across Desktop & Mobile. Provider keys stay on this device."
      actions={<Badge tone={status.email ? 'mint' : 'zinc'}>{status.email ? 'Signed in' : 'Off'}</Badge>} />
    <div className="space-y-3 px-5 pb-5 text-xs text-neutral-400">
      {!status.email && <>
        <details className="rounded-lg bg-[#191919] p-3">
          <summary className="cursor-pointer text-mint-300">Set up a free project · 3 steps</summary>
          <ol className="ml-4 mt-2 list-decimal space-y-1">
            <li>Create a Supabase project and run supabase/schema.sql in the SQL Editor.</li>
            <li>Enable GitHub or Google under Authentication → Providers.</li>
            <li>Add <code className="select-text text-neutral-200">http://127.0.0.1:18422/auth/callback</code> to the allowed redirect URLs under Authentication → URL Configuration.</li>
          </ol>
        </details>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Supabase project URL"><Input disabled={busy} value={url} placeholder="https://project.supabase.co" onChange={e => setUrl(e.target.value)} /></Field>
          <Field label="Anon or publishable key"><Input disabled={busy} type="password" value={key} onChange={e => setKey(e.target.value)} /></Field>
        </div>
      </>}
      <div className="flex items-center gap-3">
        <Toggle checked={config.autoSync} disabled={busy} onChange={autoSync => vf().data.updateSettings({sync:{ ...config,autoSync }})} />
        Sync automatically after sign-in and edits
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {status.email ? <>
          <span className="text-neutral-200">{status.email}</span>
          <Button size="sm" loading={busy} disabled={busy} onClick={() => run('syncNow')}>Sync Now</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => run('signOut')}>Sign Out</Button>
          <span>{config.lastSyncedAt ? 'Last synced ' + new Date(config.lastSyncedAt).toLocaleString() : 'No sync yet'}</span>
        </> : <>
          <Button loading={busy} disabled={busy || !url.trim() || !key.trim()} onClick={() => run('signInWithGitHub')}>Continue with GitHub</Button>
          <Button variant="secondary" loading={busy} disabled={busy || !url.trim() || !key.trim()} onClick={() => run('signInWithGoogle')}>Continue with Google</Button>
        </>}
      </div>
      {status.error && <p role="status" className="text-amber-300">{status.error}</p>}
    </div>
  </Card>;
}
