import { BookA, Check, Cpu, LayoutGrid, RotateCw, Scissors, Settings, Type, WandSparkles } from 'lucide-react';
import type { AppData, EngineStatus, HubPage } from '../../shared/types';
import { vf } from '../lib/bridge';
import { cn } from '../lib/utils';

const NAV: { id: HubPage; label: string; icon: typeof LayoutGrid }[] = [
  { id: 'home', label: 'Home', icon: LayoutGrid },
  { id: 'dictionary', label: 'Dictionary', icon: BookA },
  { id: 'snippets', label: 'Snippets', icon: Scissors },
  { id: 'styles', label: 'Style', icon: Type },
  { id: 'playground', label: 'Transforms', icon: WandSparkles },
  { id: 'models', label: 'Models', icon: Cpu },
];

/** Vertical waveform-bars brand mark. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 22 20" className={cn('h-[18px] w-auto', className)} fill="currentColor" aria-hidden>
      <rect x="0" y="6" width="2.6" height="8" rx="1.3" />
      <rect x="4.8" y="2" width="2.6" height="16" rx="1.3" />
      <rect x="9.6" y="5" width="2.6" height="10" rx="1.3" />
      <rect x="14.4" y="0" width="2.6" height="20" rx="1.3" />
      <rect x="19.2" y="7" width="2.6" height="6" rx="1.3" />
    </svg>
  );
}

export function Logo() {
  return (
    <div className="flex items-center gap-2 text-white">
      <LogoMark />
      <span className="text-[19px] font-bold leading-none tracking-[-0.02em]">VoxFlow</span>
    </div>
  );
}

/** Compact engine status chip for the top bar. */
export function EngineStatusPill({ status }: { status: EngineStatus | null }) {
  const c = status?.connection ?? 'starting';
  const tone = {
    connected: { dot: 'bg-mint-400', label: 'Engine ready' },
    starting: { dot: 'bg-amber-400 animate-pulse-dot', label: 'Engine starting' },
    offline: { dot: 'bg-neutral-500', label: 'Engine offline' },
    error: { dot: 'bg-red-400', label: 'Engine error' },
  }[c];
  const model = status?.health?.active_model;
  const restartable = c === 'error' || c === 'offline';
  return (
    <button
      type="button"
      disabled={!restartable}
      onClick={() => restartable && vf().engine.restart()}
      title={restartable ? 'Restart engine' : status?.message || (model ? `Model: ${model}` : undefined)}
      className="no-drag flex h-7 items-center gap-2 rounded-full px-2.5 text-[11.5px] font-medium text-neutral-400 transition-colors enabled:hover:bg-white/[0.05] enabled:hover:text-neutral-200 disabled:cursor-default"
    >
      <span className={cn('size-1.5 rounded-full', tone.dot)} />
      {tone.label}
      {c === 'connected' && model && <span className="max-w-40 truncate text-neutral-600">· {model}</span>}
      {restartable && <RotateCw className="size-3" />}
    </button>
  );
}

/** Window top bar: drag region + status chip + the single muted lilac "local & free" pill. */
export function TopBar({ status }: { status: EngineStatus | null }) {
  const platform = vf().platform;
  return (
    <header
      className={cn(
        'drag flex h-11 shrink-0 items-center justify-end gap-2',
        platform === 'darwin' ? 'pl-20 pr-4' : 'pl-4 pr-[150px]',
      )}
    >
      <EngineStatusPill status={status} />
      <span className="no-drag inline-flex h-7 items-center rounded-lg bg-lilac-bg px-3 text-[12px] font-medium text-lilac">
        100% Local · Free
      </span>
    </header>
  );
}

// ---------------- Setup checklist ----------------

function SetupChecklist({ data, status, onNavigate }: { data: AppData | null; status: EngineStatus | null; onNavigate: (p: HubPage) => void }) {
  if (!data) return null;
  const items: { label: string; done: boolean; page: HubPage }[] = [
    { label: 'Choose Cloud Server or Download Model', done: !!status?.health?.model_loaded || (!!data.settings.remoteServer?.enabled && !!data.settings.remoteServer.url) || (['cloud','deepgram'].includes(data.settings.asr.backend) && !!data.settings.asr.cloud_api_key.trim()), page: 'models' },
    { label: 'Select microphone', done: data.settings.microphoneId !== null, page: 'settings' },
    { label: 'Add a dictionary word', done: data.dictionary.length > 0, page: 'dictionary' },
    { label: 'Test dictation', done: data.stats.totalDictations > 0, page: 'home' },
  ];
  const done = items.filter((i) => i.done).length;
  if (done === items.length) return null;

  return (
    <div className="mx-2.5 mb-3 rounded-xl border border-white/[0.06] bg-well px-4 pb-3 pt-3.5">
      <div className="text-[12px] font-semibold text-white">Set up VoxFlow</div>
      <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-[#2a2a2a]">
        <div className="h-full rounded-full bg-mint-400 transition-[width] duration-500" style={{ width: `${(done / items.length) * 100}%` }} />
      </div>
      <ul className="mt-3 space-y-0.5">
        {items.map((it) => (
          <li key={it.label}>
            <button
              type="button"
              onClick={() => onNavigate(it.page)}
              className="flex w-full items-center gap-2.5 rounded-md py-1.5 text-left text-[11.5px] transition-colors hover:text-white"
            >
              <span
                className={cn(
                  'grid size-[17px] shrink-0 place-items-center rounded-full border transition-colors',
                  it.done ? 'border-mint-400 bg-mint-400 text-mint-950' : 'border-neutral-500',
                )}
              >
                {it.done && <Check className="size-2.5" strokeWidth={3.5} />}
              </span>
              <span className={cn(it.done ? 'text-neutral-500 line-through decoration-neutral-600' : 'text-neutral-200')}>{it.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function NavButton({ active, onClick, icon: Icon, label }: { active: boolean; onClick: () => void; icon: typeof LayoutGrid; label: string }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-[13.5px] font-medium transition-colors',
        active ? 'bg-raised text-white' : 'text-neutral-300 hover:bg-white/[0.04] hover:text-white',
      )}
    >
      <Icon className={cn('size-[17px]', active ? 'text-white' : 'text-neutral-400')} strokeWidth={1.8} />
      {label}
    </button>
  );
}

export function Sidebar({
  page,
  onNavigate,
  status,
  data,
}: {
  page: HubPage;
  onNavigate: (p: HubPage) => void;
  status: EngineStatus | null;
  data: AppData | null;
}) {
  return (
    <aside className="flex w-[218px] shrink-0 flex-col bg-shell">
      <div className="px-5 pb-6 pt-2">
        <Logo />
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2.5">
        {NAV.map((n) => (
          <NavButton key={n.id} active={n.id === page} onClick={() => onNavigate(n.id)} icon={n.icon} label={n.label} />
        ))}
      </nav>
      <SetupChecklist data={data} status={status} onNavigate={onNavigate} />
      <div className="mx-2.5 border-t border-white/[0.07] pb-3 pt-2">
        {data?.settings.sync?.userEmail && <div className="truncate px-3 py-1 text-[11px] text-mint-300" title={data.settings.sync.userEmail}>{data.settings.sync.userEmail}</div>}
        <NavButton active={page === 'settings'} onClick={() => onNavigate('settings')} icon={Settings} label="Settings" />
      </div>
    </aside>
  );
}
