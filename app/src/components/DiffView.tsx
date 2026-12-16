import { useMemo } from 'react';
import { cn, wordDiff } from '../lib/utils';

export function DiffView({ raw, polished, className }: { raw: string; polished: string; className?: string }) {
  const tokens = useMemo(() => wordDiff(raw, polished), [raw, polished]);
  return (
    <p className={cn('selectable whitespace-pre-wrap text-[13px] leading-relaxed', className)}>
      {tokens.map((t, i) =>
        t.kind === 'same' ? (
          <span key={i} className="text-zinc-300">
            {t.text}
          </span>
        ) : t.kind === 'removed' ? (
          <span key={i} className="mr-1 rounded-sm bg-red-500/10 px-0.5 text-red-300/80 line-through decoration-red-400/50">
            {t.text}
          </span>
        ) : (
          <span key={i} className="rounded-sm bg-emerald-500/12 px-0.5 text-emerald-200">
            {t.text}
          </span>
        ),
      )}
    </p>
  );
}

export function SideBySide({ raw, polished }: { raw: string; polished: string }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="rounded-xl border border-white/[0.05] bg-black/20 p-3">
        <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500">Raw transcript</div>
        <p className="selectable whitespace-pre-wrap text-[13px] leading-relaxed text-zinc-400">{raw || '—'}</p>
      </div>
      <div className="rounded-xl border border-emerald-500/10 bg-emerald-500/[0.03] p-3">
        <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-emerald-400/80">Polished</div>
        <p className="selectable whitespace-pre-wrap text-[13px] leading-relaxed text-zinc-100">{polished || '—'}</p>
      </div>
    </div>
  );
}
