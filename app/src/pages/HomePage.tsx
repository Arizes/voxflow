import {
  AppWindow,
  ChevronDown,
  Clock,
  Gauge,
  History,
  Loader2,
  Mic,
  Square,
  Trash2,
  Type,
  Undo2,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { AppData, DictationResult, EngineStatus, HistoryEntry, HubPage } from '../../shared/types';
import { DiffView, SideBySide } from '../components/DiffView';
import { Badge, Button, Card, CardHeader, CopyButton, EmptyState, KeyCombo, PageHeader, SearchInput } from '../components/ui';
import { Waveform } from '../components/Waveform';
import { useAudioLevel, useDictationState, useInsights, useNow, vf } from '../lib/bridge';
import { categoryLabel, cn, formatDuration, formatMinutes, formatNumber, styleLabel, timeAgo } from '../lib/utils';

function Kpi({ icon, label, value, sub, accent }: { icon: ReactNode; label: string; value: ReactNode; sub: ReactNode; accent: string }) {
  return (
    <Card className="relative overflow-hidden p-4">
      <div className={cn('pointer-events-none absolute -right-8 -top-8 size-24 rounded-full blur-2xl opacity-40', accent)} />
      <div className="flex items-center gap-2 text-[11.5px] font-medium text-zinc-500">
        {icon}
        {label}
      </div>
      <div className="mt-2.5 text-[26px] font-semibold leading-none tracking-tight text-zinc-50 tabular-nums">{value}</div>
      <div className="mt-2 text-[11.5px] text-zinc-500">{sub}</div>
    </Card>
  );
}

function TestPad({ engineReady }: { engineReady: boolean }) {
  const state = useDictationState();
  const mine = state.source === 'hub';
  const recording = state.phase === 'recording' && mine;
  const busy = (state.phase === 'transcribing' || state.phase === 'polishing') && mine;
  const level = useAudioLevel(recording);
  const now = useNow(recording, 200);
  const [result, setResult] = useState<DictationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pressedAt = useRef(0);
  const startedHere = useRef(false);

  const stop = async () => {
    const r = await vf().dictation.stop({ inject: false });
    if (r.ok) setResult(r);
    else if (r.error && r.error !== 'Not recording') setError(r.error);
  };

  const onDown = async () => {
    setError(null);
    if (state.phase === 'recording') {
      startedHere.current = false;
      await stop();
      return;
    }
    if (busy) return;
    pressedAt.current = Date.now();
    startedHere.current = true;
    const r = await vf().dictation.start({ source: 'hub', handsFree: true });
    if (!r.ok) {
      startedHere.current = false;
      setError(r.error ?? 'Could not start recording');
    }
  };

  const onUp = async () => {
    if (!startedHere.current) return;
    startedHere.current = false;
    if (Date.now() - pressedAt.current >= 500) await stop(); // held → push-to-talk
  };

  const res = result?.response;

  return (
    <Card className="col-span-3 flex flex-col">
      <CardHeader
        title="Live Dictation Test Pad"
        description="Hold to talk, or click to start/stop. Tests mic → ASR → polishing without global hotkeys."
        icon={<Mic className="size-4" />}
        actions={res && <Button size="sm" variant="ghost" onClick={() => setResult(null)} icon={<X className="size-3.5" />}>Clear</Button>}
      />
      <div className="flex flex-1 items-center gap-5 px-5 pb-5">
        <div className="flex flex-col items-center gap-2">
          <button
            disabled={!engineReady || busy}
            onPointerDown={onDown}
            onPointerUp={onUp}
            onPointerLeave={() => void onUp()}
            className={cn(
              'relative grid size-[84px] shrink-0 place-items-center rounded-full border transition-all duration-200 disabled:opacity-40',
              recording
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300 shadow-[0_0_0_8px_rgba(16,185,129,0.06),0_0_40px_-6px_rgba(16,185,129,0.5)]'
                : 'border-white/10 bg-gradient-to-b from-white/[0.07] to-white/[0.02] text-zinc-200 hover:border-white/20 hover:shadow-[0_0_30px_-8px_rgba(139,92,246,0.5)]',
            )}
            style={recording ? { transform: `scale(${1 + level.rms * 0.08})` } : undefined}
          >
            {busy ? <Loader2 className="size-6 animate-spin" /> : recording ? <Square className="size-5 fill-current" /> : <Mic className="size-6" />}
          </button>
          <span className="h-4 font-mono text-[11px] tabular-nums text-zinc-500">
            {recording ? formatDuration(state.startedAt ? now - state.startedAt : 0) : busy ? (state.phase === 'polishing' ? 'polishing' : 'transcribing') : ''}
          </span>
        </div>

        <div className="min-w-0 flex-1">
          {recording ? (
            <div className="flex h-[108px] flex-col items-center justify-center gap-3 rounded-xl border border-emerald-500/10 bg-emerald-500/[0.03]">
              <Waveform bands={level.bands} active className="text-emerald-300" height={36} barWidth={5} gap={5} />
              <span className="text-xs text-zinc-400">{level.speech ? 'Listening…' : 'Waiting for speech…'}</span>
            </div>
          ) : res ? (
            <div className="space-y-2.5 animate-fade-up">
              <div className="selectable rounded-xl border border-white/[0.06] bg-black/25 p-3 text-[13.5px] leading-relaxed text-zinc-100">
                {res.polished_text || res.raw_text || <span className="text-zinc-500">No speech detected.</span>}
              </div>
              {res.raw_text && res.raw_text !== res.polished_text && (
                <DiffView raw={res.raw_text} polished={res.polished_text} className="px-1 text-xs" />
              )}
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone="sky">ASR {res.asr_latency_ms} ms</Badge>
                <Badge tone="violet">Polish {res.polish_latency_ms} ms</Badge>
                <Badge tone="emerald">{res.fixes_count} fixes</Badge>
                <Badge>{res.wpm} wpm</Badge>
                <Badge>{res.polishing_provider_used}</Badge>
                {res.fallback_reason && <Badge tone="amber">fallback: {res.fallback_reason}</Badge>}
                <div className="ml-auto">
                  <CopyButton text={res.polished_text || res.raw_text} />
                </div>
              </div>
            </div>
          ) : (
            <div className="flex h-[108px] flex-col justify-center rounded-xl border border-dashed border-white/[0.07] px-4 text-xs text-zinc-500">
              {error ? (
                <span className="text-red-300">{error}</span>
              ) : !engineReady ? (
                'The engine is offline — start it from Models & Engine.'
              ) : (
                <>
                  <span className="text-zinc-300">Try: “um so book the meeting for monday actually make that tuesday”</span>
                  <span className="mt-1">VoxFlow removes fillers, resolves the correction and formats the sentence.</span>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

function ActivityChart({ daily }: { daily: { date: string; words: number; count: number }[] }) {
  const max = Math.max(1, ...daily.map((d) => d.words));
  return (
    <div className="flex h-[88px] items-end gap-[3px]">
      {daily.map((d) => (
        <div key={d.date} className="group relative flex h-full flex-1 items-end" title={`${d.date}: ${d.words} words · ${d.count} dictations`}>
          <div
            className={cn(
              'w-full rounded-[3px] transition-all',
              d.words > 0 ? 'bg-gradient-to-t from-emerald-500/50 to-violet-400/70 group-hover:to-violet-300' : 'bg-white/[0.04]',
            )}
            style={{ height: d.words > 0 ? `${Math.max(8, (d.words / max) * 100)}%` : 3 }}
          />
        </div>
      ))}
    </div>
  );
}

function HistoryItem({ h }: { h: HistoryEntry }) {
  const [open, setOpen] = useState(false);
  const text = h.undone ? h.raw_text : h.polished_text;
  const changed = h.raw_text.trim() !== h.polished_text.trim();
  return (
    <div className="group border-t border-white/[0.04] px-5 py-3 transition-colors first:border-t-0 hover:bg-white/[0.015]">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg border border-white/[0.06] bg-white/[0.03] text-zinc-500">
          {h.mode === 'command' ? <Wand2 className="size-3.5 text-violet-300" /> : <AppWindow className="size-3.5" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className={cn('selectable text-[13px] leading-relaxed', h.undone ? 'text-zinc-400' : 'text-zinc-100')}>{text}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
            <span className="text-zinc-400">{h.app_name || 'Unknown app'}</span>
            <span>·</span>
            <span>{timeAgo(h.timestamp)}</span>
            <Badge>{categoryLabel(h.category)}</Badge>
            <Badge tone="violet">{styleLabel(h.style)}</Badge>
            <span>{h.words_count} words</span>
            <span>·</span>
            <span>{h.wpm} wpm</span>
            {h.fixes_count > 0 && <Badge tone="emerald">{h.fixes_count} fixes</Badge>}
            {h.undone && <Badge tone="amber">AI edit undone</Badge>}
            {!h.injected && <Badge>not pasted</Badge>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">
          {changed && (
            <>
              <Button
                variant="ghost"
                size="icon"
                className={cn('h-7 w-7', h.undone && 'text-amber-300')}
                title={h.undone ? 'Restore AI edit' : 'Undo AI edit (use raw transcript)'}
                onClick={() => vf().data.setHistoryUndone(h.id, !h.undone)}
                icon={<Undo2 className="size-3.5" />}
              />
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                title="Raw vs polished"
                onClick={() => setOpen((o) => !o)}
                icon={<ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} />}
              />
            </>
          )}
          <CopyButton text={text} />
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 hover:text-red-300"
            title="Delete"
            onClick={() => vf().data.removeHistory(h.id)}
            icon={<Trash2 className="size-3.5" />}
          />
        </div>
      </div>
      {open && (
        <div className="mt-3 space-y-3 pl-10 animate-fade-up">
          <DiffView raw={h.raw_text} polished={h.polished_text} className="text-xs" />
          <SideBySide raw={h.raw_text} polished={h.polished_text} />
          <div className="flex gap-3 text-[11px] text-zinc-500">
            <span>ASR {h.asr_latency_ms} ms</span>
            <span>Polish {h.polish_latency_ms} ms</span>
            <span>Audio {formatDuration(h.duration_ms)}</span>
            <span>{h.provider}</span>
            {h.language && <span>lang: {h.language}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

export function HomePage({ data, status, onNavigate }: { data: AppData; status: EngineStatus | null; onNavigate: (p: HubPage) => void }) {
  const insights = useInsights(data);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(25);
  const engineReady = status?.connection === 'connected';

  const history = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? data.history.filter((h) => `${h.polished_text} ${h.raw_text} ${h.app_name}`.toLowerCase().includes(q))
      : data.history;
    return list;
  }, [data.history, query]);

  const ins = insights;
  const totalCat = ins?.categories.reduce((a, c) => a + c.count, 0) ?? 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Home"
        description="Speak naturally anywhere — VoxFlow transcribes locally, polishes your words and types them into the active app."
        actions={
          <div className="flex items-center gap-2 text-xs text-zinc-500">
            Hold <KeyCombo combo={data.settings.hotkeys.pushToTalk} /> to dictate
          </div>
        }
      />

      <div className="grid grid-cols-4 gap-3">
        <Kpi
          icon={<Type className="size-3.5" />}
          label="Total words"
          value={formatNumber(ins?.totalWords ?? 0)}
          sub={`${ins?.totalDictations ?? 0} dictations${ins?.streakDays ? ` · ${ins.streakDays}-day streak` : ''}`}
          accent="bg-emerald-500"
        />
        <Kpi
          icon={<Gauge className="size-3.5" />}
          label="Average speed"
          value={
            <>
              {ins?.averageWpm ?? 0}
              <span className="ml-1 text-sm font-medium text-zinc-500">wpm</span>
            </>
          }
          sub={ins && ins.averageWpm > 45 ? `${(ins.averageWpm / 45).toFixed(1)}× faster than typing` : 'vs ~45 wpm typing'}
          accent="bg-violet-500"
        />
        <Kpi
          icon={<Zap className="size-3.5" />}
          label="Fixes by VoxFlow"
          value={formatNumber(ins?.totalFixes ?? 0)}
          sub="fillers, corrections & formatting"
          accent="bg-sky-500"
        />
        <Kpi
          icon={<Clock className="size-3.5" />}
          label="Time saved"
          value={formatMinutes(ins?.timeSavedMinutes ?? 0)}
          sub="compared to typing at 45 wpm"
          accent="bg-amber-500"
        />
      </div>

      <div className="grid grid-cols-5 gap-3">
        <TestPad engineReady={engineReady} />
        <Card className="col-span-2 flex flex-col">
          <CardHeader title="Last 30 days" description="Words dictated per day" />
          <div className="px-5">{ins && <ActivityChart daily={ins.daily} />}</div>
          <div className="mt-4 flex-1 space-y-2 px-5 pb-5">
            {ins && ins.categories.length > 0 ? (
              ins.categories.slice(0, 4).map((c) => (
                <div key={c.category} className="flex items-center gap-3 text-xs">
                  <span className="w-28 truncate text-zinc-400">{categoryLabel(c.category)}</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.05]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-emerald-400/70 to-violet-400/70"
                      style={{ width: `${(c.count / Math.max(1, totalCat)) * 100}%` }}
                    />
                  </div>
                  <span className="w-8 text-right tabular-nums text-zinc-500">{c.count}</span>
                </div>
              ))
            ) : (
              <p className="text-xs text-zinc-600">App categories appear here once you start dictating.</p>
            )}
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Recent activity"
          description={
            data.settings.historyRetentionDays === -1
              ? 'History is disabled in Settings → Privacy.'
              : 'Polished output, raw transcript diff and one-click undo of AI edits.'
          }
          icon={<History className="size-4" />}
          actions={<SearchInput value={query} onChange={setQuery} placeholder="Search history…" />}
        />
        {history.length === 0 ? (
          <EmptyState
            icon={<Mic className="size-4" />}
            title={query ? 'No matches' : 'No dictations yet'}
            description={query ? 'Try a different search.' : 'Use the test pad above or your hotkey in any app.'}
            action={!engineReady && !query ? <Button size="sm" onClick={() => onNavigate('models')}>Set up engine</Button> : undefined}
          />
        ) : (
          <div>
            {history.slice(0, limit).map((h) => (
              <HistoryItem key={h.id} h={h} />
            ))}
            {history.length > limit && (
              <div className="border-t border-white/[0.04] p-2 text-center">
                <Button variant="ghost" size="sm" onClick={() => setLimit((l) => l + 25)}>
                  Show more ({history.length - limit})
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
