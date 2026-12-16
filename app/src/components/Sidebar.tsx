import {
  BookA,
  Boxes,
  Cpu,
  FlaskConical,
  Home,
  Palette,
  RotateCw,
  Settings,
  TextQuote,
} from 'lucide-react';
import type { EngineStatus, HubPage } from '../../shared/types';
import { vf } from '../lib/bridge';
import { cn } from '../lib/utils';
import { KeyCombo } from './ui';

const NAV: { id: HubPage; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Home & Insights', icon: Home },
  { id: 'dictionary', label: 'Dictionary', icon: BookA },
  { id: 'snippets', label: 'Snippets', icon: TextQuote },
  { id: 'styles', label: 'Styles & Apps', icon: Palette },
  { id: 'playground', label: 'Command Mode', icon: FlaskConical },
  { id: 'models', label: 'Models & Engine', icon: Cpu },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Logo() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="relative grid size-7 place-items-center rounded-lg bg-gradient-to-br from-zinc-800 to-zinc-950 border border-white/10 shadow-[0_4px_16px_-4px_rgba(139,92,246,0.45)]">
        <div className="flex items-center gap-[2px]">
          {[5, 9, 13, 9, 5].map((h, i) => (
            <span
              key={i}
              className="w-[2px] rounded-full"
              style={{ height: h, background: `color-mix(in oklab, #34d399 ${100 - i * 25}%, #a78bfa)` }}
            />
          ))}
        </div>
      </div>
      <div className="leading-none">
        <div className="text-[14px] font-semibold tracking-tight text-zinc-50">VoxFlow</div>
        <div className="mt-0.5 text-[10px] font-medium text-zinc-500">local-first dictation</div>
      </div>
    </div>
  );
}

export function EngineStatusPill({ status }: { status: EngineStatus | null }) {
  const c = status?.connection ?? 'starting';
  const tone = {
    connected: { dot: 'bg-emerald-400', text: 'text-emerald-300', label: 'Connected' },
    starting: { dot: 'bg-amber-400 animate-pulse-dot', text: 'text-amber-300', label: 'Starting' },
    offline: { dot: 'bg-zinc-500', text: 'text-zinc-400', label: 'Offline' },
    error: { dot: 'bg-red-400', text: 'text-red-300', label: 'Error' },
  }[c];
  const model = status?.health?.active_model;
  const loaded = status?.health?.model_loaded;
  return (
    <div className="glass rounded-xl px-3 py-2.5" title={status?.message}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className={cn('size-1.5 rounded-full', tone.dot)} />
          <span className={cn('text-xs font-medium', tone.text)}>Engine {tone.label}</span>
        </div>
        {(c === 'error' || c === 'offline') && (
          <button
            className="text-zinc-500 hover:text-zinc-200 transition-colors"
            title="Restart engine"
            onClick={() => vf().engine.restart()}
          >
            <RotateCw className="size-3" />
          </button>
        )}
      </div>
      <div className="mt-1 truncate text-[11px] text-zinc-500">
        {c === 'connected'
          ? model
            ? `${model}${loaded ? '' : ' · not loaded'}`
            : 'No model selected'
          : status?.message || 'Waiting for engine…'}
      </div>
    </div>
  );
}

export function Sidebar({
  page,
  onNavigate,
  status,
  pttHotkey,
}: {
  page: HubPage;
  onNavigate: (p: HubPage) => void;
  status: EngineStatus | null;
  pttHotkey: string;
}) {
  return (
    <aside className="flex w-[232px] shrink-0 flex-col border-r border-white/[0.05] bg-obsidian-900/60">
      <div className="drag h-10 shrink-0" />
      <div className="px-4 pb-4">
        <Logo />
      </div>
      <div className="px-3 pb-3">
        <EngineStatusPill status={status} />
      </div>
      <nav className="flex-1 space-y-0.5 px-2.5 py-1">
        {NAV.map((n) => {
          const Icon = n.icon;
          const active = n.id === page;
          return (
            <button
              key={n.id}
              onClick={() => onNavigate(n.id)}
              className={cn(
                'group relative flex w-full items-center gap-2.5 rounded-lg px-2.5 h-8 text-[13px] font-medium transition-all',
                active ? 'bg-white/[0.07] text-zinc-50' : 'text-zinc-400 hover:bg-white/[0.035] hover:text-zinc-200',
              )}
            >
              {active && <span className="absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-gradient-to-b from-emerald-400 to-violet-400" />}
              <Icon className={cn('size-4 transition-colors', active ? 'text-zinc-200' : 'text-zinc-500 group-hover:text-zinc-400')} strokeWidth={1.75} />
              {n.label}
            </button>
          );
        })}
      </nav>
      <div className="m-3 rounded-xl border border-white/[0.05] bg-white/[0.02] p-3">
        <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
          <Boxes className="size-3" /> Dictate anywhere
        </div>
        <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-400">
          <span>Hold</span>
          <KeyCombo combo={pttHotkey} />
        </div>
        <div className="mt-1.5 text-[10.5px] text-zinc-600">Double-tap to lock hands-free · Esc cancels</div>
      </div>
    </aside>
  );
}
