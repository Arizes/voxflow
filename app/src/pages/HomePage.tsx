import { AppWindow, ChevronDown, History, Loader2, Mic, Square, Trash2, Undo2, Wand2, X } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { AppData, DictationResult, EngineStatus, HistoryEntry, HubPage } from '../../shared/types';
import { DiffView, SideBySide } from '../components/DiffView';
import { ComicSticker, NotebookSticker, TurntableSticker } from '../components/Stickers';
import { Badge, Button, Card, CopyButton, EmptyState, KeyCombo, PageHeader, SearchInput } from '../components/ui';
import { Waveform } from '../components/Waveform';
import { useAudioLevel, useDictationState, useInsights, useNow, vf } from '../lib/bridge';
import { categoryLabel, cn, formatDuration, formatMinutes, formatNumber, styleLabel, timeAgo } from '../lib/utils';

// ---------------- helpers ----------------

const DAY = 86_400_000;
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const atNoon = (ts: number) => {
  const d = new Date(ts);
  d.setHours(12, 0, 0, 0);
  return d;
};

function computeStreaks(daily: Record<string, { words: number; count: number }>) {
  const today = atNoon(Date.now());
  const has = (d: Date) => (daily[dayKey(d)]?.count ?? 0) > 0;

  let current = 0;
  let cursor = has(today) ? today : new Date(today.getTime() - DAY);
  while (has(cursor)) {
    current++;
    cursor = new Date(cursor.getTime() - DAY);
  }

  let longest = 0;
  let run = 0;
  let prev: number | null = null;
  for (const key of Object.keys(daily).sort()) {
    if ((daily[key]?.count ?? 0) <= 0) continue;
    const t = atNoon(new Date(`${key}T12:00:00`).getTime()).getTime();
    run = prev !== null && Math.round((t - prev) / DAY) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = t;
  }
  return { current, longest: Math.max(longest, current) };
}

function wordsMilestone(words: number): { line: string; sticker: 'notebook' | 'comic' } {
  if (words === 0) return { line: 'Your first page is waiting.', sticker: 'notebook' };
  if (words < 60) return { line: "You've written a sticky note.", sticker: 'notebook' };
  if (words < 300) return { line: "You've written a postcard.", sticker: 'notebook' };
  if (words < 1000) return { line: "You've written a cover letter.", sticker: 'notebook' };
  if (words < 2000) return { line: "You've written a short story.", sticker: 'notebook' };
  if (words < 7500) return { line: "You've written a comic book.", sticker: 'comic' };
  if (words < 20000) return { line: "You've written a novelette.", sticker: 'comic' };
  if (words < 50000) return { line: "You've written a novella.", sticker: 'comic' };
  if (words < 100000) return { line: "You've written a novel.", sticker: 'comic' };
  return { line: "You've written a trilogy.", sticker: 'comic' };
}

function timeMilestone(min: number) {
  if (min <= 0) return 'Every dictation buys back time.';
  if (min < 1) return 'Enough time for a deep breath.';
  if (min < 6) return 'Enough time for a song.';
  if (min < 25) return 'Enough time for an album side.';
  if (min < 60) return 'Enough time for a sitcom episode.';
  if (min < 180) return 'Enough time for a movie.';
  return 'Enough time for a road trip.';
}

function speedPercentile(wpm: number) {
  if (wpm >= 150) return 1;
  if (wpm >= 130) return 2;
  if (wpm >= 110) return 5;
  if (wpm >= 95) return 10;
  if (wpm >= 75) return 25;
  if (wpm >= 55) return 50;
  return null;
}

// ---------------- bento cards ----------------

function BentoCard({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('relative overflow-hidden rounded-2xl border border-white/[0.07] bg-card p-6', className)}>{children}</div>;
}

function CardLabel({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-[14px] font-semibold text-white">{children}</span>
      {aside}
    </div>
  );
}

const Numeral = ({ children }: { children: ReactNode }) => (
  <div className="mt-1.5 text-[30px] font-semibold leading-tight tracking-[-0.02em] text-white tabular-nums">{children}</div>
);

const WEEKS = 17;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function Heatmap({ daily }: { daily: Record<string, { words: number; count: number }> }) {
  const { columns, labels } = useMemo(() => {
    const today = atNoon(Date.now());
    const start = new Date(today.getTime() - (today.getDay() + (WEEKS - 1) * 7) * DAY);
    const todayKey = dayKey(today);
    const cols: { key: string; words: number; future: boolean; today: boolean }[][] = [];
    const labels: (string | null)[] = [];
    let max = 1;
    for (let w = 0; w < WEEKS; w++) {
      const col = [];
      for (let d = 0; d < 7; d++) {
        const date = new Date(start.getTime() + (w * 7 + d) * DAY);
        const key = dayKey(date);
        const words = daily[key]?.words ?? 0;
        max = Math.max(max, words);
        col.push({ key, words, future: date.getTime() > today.getTime(), today: key === todayKey });
      }
      cols.push(col);
      const first = new Date(start.getTime() + w * 7 * DAY);
      const prev = new Date(start.getTime() + (w - 1) * 7 * DAY);
      labels.push(w === 0 || first.getMonth() !== prev.getMonth() ? MONTHS[first.getMonth()] : null);
    }
    // drop a leading label that would collide with the next month's label
    if (labels[0] && labels.slice(1, 3).some(Boolean)) labels[0] = null;
    return { columns: cols.map((c) => c.map((x) => ({ ...x, level: x.words <= 0 ? 0 : x.words / max }))), labels };
  }, [daily]);

  const tone = (l: number) => (l <= 0 ? 'bg-cell' : l < 0.34 ? 'bg-mint-700' : l < 0.67 ? 'bg-mint-500' : 'bg-mint-300');

  return (
    <div>
      <div className="mb-1.5 grid gap-[4px]" style={{ gridTemplateColumns: `repeat(${WEEKS}, minmax(0, 1fr))` }}>
        {labels.map((l, i) => (
          <span key={i} className="whitespace-nowrap text-[10.5px] leading-none text-neutral-500">
            {l ?? ''}
          </span>
        ))}
      </div>
      <div className="grid grid-flow-col gap-[4px]" style={{ gridTemplateColumns: `repeat(${WEEKS}, minmax(0, 1fr))`, gridTemplateRows: 'repeat(7, auto)' }}>
        {columns.flat().map((c) => (
          <span
            key={c.key}
            title={c.future ? undefined : `${c.key}: ${c.words} words`}
            className={cn(
              'aspect-square rounded-[3px]',
              c.future ? 'invisible' : tone(c.level),
              c.today && 'outline outline-[1.5px] outline-offset-1 outline-mint-300',
            )}
          />
        ))}
      </div>
    </div>
  );
}

function StreakCard({ data }: { data: AppData }) {
  const { current, longest } = useMemo(() => computeStreaks(data.stats.daily), [data.stats.daily]);
  return (
    <BentoCard className="row-span-2 flex flex-col">
      <CardLabel aside={<span className="text-[14px] font-medium text-mint-400">{current > 0 ? 'Welcome back' : 'Start today'}</span>}>Streak</CardLabel>
      <Numeral>
        {current} {current === 1 ? 'day' : 'days'}
      </Numeral>
      <div className="text-[12.5px] text-neutral-400">
        Longest: {longest} {longest === 1 ? 'day' : 'days'}
      </div>
      <div className="mt-auto pt-6">
        <Heatmap daily={data.stats.daily} />
      </div>
    </BentoCard>
  );
}

function WordsCard({ words }: { words: number }) {
  const m = wordsMilestone(words);
  return (
    <BentoCard className="min-h-[168px]">
      <CardLabel>Words dictated</CardLabel>
      <Numeral>{formatNumber(words)}</Numeral>
      <p className="max-w-[48%] text-[13px] leading-snug text-neutral-400">{m.line}</p>
      {m.sticker === 'comic' ? (
        <ComicSticker className="absolute bottom-3 right-6 h-[106px]" />
      ) : (
        <NotebookSticker className="absolute bottom-3 right-6 h-[104px]" />
      )}
    </BentoCard>
  );
}

function DictationsCard({ count, savedMin, fixes }: { count: number; savedMin: number; fixes: number }) {
  return (
    <BentoCard className="min-h-[168px]">
      <CardLabel aside={<span className="text-[12.5px] text-neutral-400">{formatMinutes(savedMin)} saved</span>}>Dictations</CardLabel>
      <Numeral>{formatNumber(count)}</Numeral>
      <p className="max-w-[46%] text-[13px] leading-snug text-neutral-400">{timeMilestone(savedMin)}</p>
      {fixes > 0 && <p className="mt-1 text-[11.5px] text-mint-400/90">{formatNumber(fixes)} fixes by VoxFlow</p>}
      <TurntableSticker className="absolute -bottom-1 right-4 h-[100px]" />
    </BentoCard>
  );
}

const GAUGE_MAX = 130;

function SpeedCard({ wpm }: { wpm: number }) {
  const pct = Math.min(100, (wpm / GAUGE_MAX) * 100);
  const top = speedPercentile(wpm);
  const arc = 'M 22 104 A 78 78 0 0 1 178 104';
  return (
    <div className="relative row-span-2 flex flex-col overflow-hidden rounded-2xl bg-forest p-6">
      <div className="flex items-start justify-between gap-3">
        <span className="text-[14px] font-semibold text-white">Dictation speed</span>
        {top !== null && <span className="text-[14px] font-medium text-mint-400">Top {top}%</span>}
      </div>
      <div className="relative mx-auto mt-auto w-full max-w-[230px] pb-2">
        <svg viewBox="0 0 200 116" className="w-full" aria-hidden>
          <path d={arc} fill="none" stroke="var(--color-forest-track)" strokeWidth="20" strokeLinecap="round" />
          {pct > 0 && (
            <path
              d={arc}
              fill="none"
              stroke="#8fd8cd"
              strokeWidth="20"
              strokeLinecap="round"
              pathLength={100}
              strokeDasharray={`${pct} 100`}
              className="transition-[stroke-dasharray] duration-700 ease-out"
            />
          )}
        </svg>
        <div className="absolute inset-x-0 bottom-3 text-center">
          <div className="text-[32px] font-semibold leading-none tracking-[-0.02em] text-white tabular-nums">{wpm}</div>
          <div className="mt-1.5 text-[13px] text-mint-100/75">Words per minute</div>
        </div>
      </div>
      <div className="mb-auto" />
    </div>
  );
}

// ---------------- test pad ----------------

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
    setResult(null);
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
    <BentoCard className="col-span-3 flex flex-col p-0">
      <div className="flex items-start justify-between gap-4 px-6 pt-5">
        <div>
          <div className="text-[14px] font-semibold text-white">Quick dictation test</div>
          <p className="mt-0.5 text-[12px] text-neutral-500">Hold to talk, or click to start/stop. Mic → ASR → polish, no hotkeys needed.</p>
        </div>
        {res && (
          <Button size="sm" variant="ghost" onClick={() => setResult(null)} icon={<X className="size-3.5" />}>
            Clear
          </Button>
        )}
      </div>
      <div className="flex flex-1 items-center gap-5 px-6 pb-6 pt-4">
        <div className="flex flex-col items-center gap-2">
          <button
            disabled={!engineReady || busy}
            onPointerDown={onDown}
            onPointerUp={onUp}
            onPointerLeave={() => void onUp()}
            className={cn(
              'relative grid size-[80px] shrink-0 place-items-center rounded-full transition-all duration-200 disabled:opacity-40',
              recording
                ? 'bg-mint-400 text-mint-950 ring-8 ring-mint-400/10'
                : 'border border-white/[0.08] bg-raised text-neutral-100 hover:border-mint-400/40 hover:text-mint-300',
            )}
            style={recording ? { transform: `scale(${1 + level.rms * 0.08})` } : undefined}
          >
            {busy ? <Loader2 className="size-6 animate-spin" /> : recording ? <Square className="size-5 fill-current" /> : <Mic className="size-6" />}
          </button>
          <span className="h-4 font-mono text-[11px] tabular-nums text-neutral-500">
            {recording ? formatDuration(state.startedAt ? now - state.startedAt : 0) : busy ? (state.phase === 'polishing' ? 'polishing' : 'transcribing') : ''}
          </span>
        </div>

        <div className="min-w-0 flex-1">
          {recording ? (
            <div className="flex h-[108px] flex-col items-center justify-center gap-3 rounded-xl bg-forest">
              <Waveform bands={level.bands} active className="text-mint-300" height={36} barWidth={5} gap={5} />
              <span className="text-xs text-mint-100/70">{level.speech ? 'Listening…' : 'Waiting for speech…'}</span>
            </div>
          ) : res ? (
            <div className="space-y-2.5 animate-fade-up">
              <div className="selectable rounded-xl border border-white/[0.06] bg-[#171717] p-3 text-[13.5px] leading-relaxed text-neutral-100">
                {res.polished_text || res.raw_text || <span className="text-neutral-500">No speech detected.</span>}
              </div>
              {res.raw_text && res.raw_text !== res.polished_text && <DiffView raw={res.raw_text} polished={res.polished_text} className="px-1 text-xs" />}
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge>ASR {res.asr_latency_ms} ms</Badge>
                <Badge tone="teal">Polish {res.polish_latency_ms} ms</Badge>
                <Badge tone="mint">{res.fixes_count} fixes</Badge>
                <Badge>{res.wpm} wpm</Badge>
                <Badge>{res.polishing_provider_used}</Badge>
                {res.fallback_reason && <Badge tone="amber">fallback: {res.fallback_reason}</Badge>}
                <div className="ml-auto">
                  <CopyButton text={res.polished_text || res.raw_text} />
                </div>
              </div>
            </div>
          ) : (
            <div className="flex h-[108px] flex-col justify-center rounded-xl border border-dashed border-white/[0.08] px-4 text-xs text-neutral-500">
              {error ? (
                <div className="space-y-2"><p className="text-red-300">{error}</p>
                  {/No speech model ready|Enter your API key/i.test(error) && <Button size="sm" onClick={() => vf().window.openModels()}>Open Models &amp; Cloud Setup</Button>}
                </div>
              ) : !engineReady ? (
                'The engine is offline — start it from Models.'
              ) : (
                <>
                  <span className="text-neutral-200">Try: “um so book the meeting for monday actually make that tuesday”</span>
                  <span className="mt-1">VoxFlow removes fillers, resolves the correction and formats the sentence.</span>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </BentoCard>
  );
}

function WhereCard({ categories }: { categories: { category: HistoryEntry['category']; count: number }[] }) {
  const total = categories.reduce((a, c) => a + c.count, 0);
  return (
    <BentoCard className="col-span-2 flex flex-col">
      <CardLabel>Where you dictate</CardLabel>
      <div className="mt-4 flex-1 space-y-3">
        {categories.length > 0 ? (
          categories.slice(0, 5).map((c) => (
            <div key={c.category} className="flex items-center gap-3 text-[12px]">
              <span className="w-24 truncate text-neutral-300">{categoryLabel(c.category)}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-cell">
                <div className="h-full rounded-full bg-mint-400" style={{ width: `${(c.count / Math.max(1, total)) * 100}%` }} />
              </div>
              <span className="w-7 text-right tabular-nums text-neutral-500">{c.count}</span>
            </div>
          ))
        ) : (
          <p className="text-[12px] text-neutral-500">App categories appear here once you start dictating.</p>
        )}
      </div>
    </BentoCard>
  );
}

// ---------------- history ----------------

function HistoryItem({ h }: { h: HistoryEntry }) {
  const [open, setOpen] = useState(false);
  const text = h.undone ? h.raw_text : h.polished_text;
  const changed = h.raw_text.trim() !== h.polished_text.trim();
  return (
    <div className="group border-t border-white/[0.05] px-6 py-3.5 transition-colors first:border-t-0 hover:bg-white/[0.015]">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-raised text-neutral-400">
          {h.mode === 'command' ? <Wand2 className="size-3.5 text-mint-300" /> : <AppWindow className="size-3.5" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className={cn('selectable text-[13px] leading-relaxed', h.undone ? 'text-neutral-400' : 'text-neutral-100')}>{text}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-neutral-500">
            <span className="text-neutral-300">{h.app_name || 'Unknown app'}</span>
            <span>·</span>
            <span>{timeAgo(h.timestamp)}</span>
            <Badge>{categoryLabel(h.category)}</Badge>
            <Badge tone="teal">{styleLabel(h.style)}</Badge>
            <span>{h.words_count} words</span>
            <span>·</span>
            <span>{h.wpm} wpm</span>
            {h.fixes_count > 0 && <Badge tone="mint">{h.fixes_count} fixes</Badge>}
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
          <div className="flex gap-3 text-[11px] text-neutral-500">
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

const SectionTitle = ({ children, aside }: { children: ReactNode; aside?: ReactNode }) => (
  <div className="mb-4 mt-11 flex items-end justify-between gap-4">
    <h2 className="text-[17px] font-semibold tracking-tight text-white">{children}</h2>
    {aside}
  </div>
);

// ---------------- page ----------------

export function HomePage({ data, status, onNavigate }: { data: AppData; status: EngineStatus | null; onNavigate: (p: HubPage) => void }) {
  const ins = useInsights(data);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(25);
  const engineReady = status?.connection === 'connected';

  const history = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? data.history.filter((h) => `${h.polished_text} ${h.raw_text} ${h.app_name}`.toLowerCase().includes(q)) : data.history;
  }, [data.history, query]);

  const words = ins?.totalWords ?? data.stats.totalWords;
  const dictations = ins?.totalDictations ?? data.stats.totalDictations;

  return (
    <div>
      <PageHeader
        title="Home"
        actions={
          <div className="flex items-center gap-2 text-[12px] text-neutral-500">
            Hold <KeyCombo combo={data.settings.hotkeys.pushToTalk} /> to dictate
          </div>
        }
      />

      <div className="mb-6 flex border-b border-white/[0.08]">
        <span className="-mb-px border-b-2 border-white pb-3 text-[13.5px] font-semibold text-white">Your Flow</span>
      </div>

      <div className="grid grid-cols-[1fr_1fr_0.8fr] grid-rows-[auto_auto] gap-4">
        <StreakCard data={data} />
        <WordsCard words={words} />
        <SpeedCard wpm={ins?.averageWpm ?? 0} />
        <DictationsCard count={dictations} savedMin={ins?.timeSavedMinutes ?? 0} fixes={ins?.totalFixes ?? 0} />
      </div>

      <SectionTitle>Try it out</SectionTitle>
      <div className="grid grid-cols-5 gap-4">
        <TestPad engineReady={engineReady} />
        <WhereCard categories={ins?.categories ?? []} />
      </div>

      <SectionTitle aside={<SearchInput value={query} onChange={setQuery} placeholder="Search history…" />}>Recent activity</SectionTitle>
      <Card>
        {data.settings.historyRetentionDays === -1 && (
          <div className="flex items-center gap-2 border-b border-white/[0.05] px-6 py-3 text-[12px] text-neutral-500">
            <History className="size-3.5" /> History is disabled in Settings → Privacy.
          </div>
        )}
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
              <div className="border-t border-white/[0.05] p-2 text-center">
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
