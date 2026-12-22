import { AlertTriangle, Check, Copy, Lock, Mic, Sparkles, Wand2, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Waveform } from '../components/Waveform';
import { useAppData, useAudioLevel, useDictationState, useNow, vf } from '../lib/bridge';
import { playSound } from '../lib/sounds';
import { cn, formatDuration } from '../lib/utils';

function prettyCombo(combo: string, platform: string) {
  return combo
    .split('+')
    .map((k) => {
      const l = k.trim().toLowerCase();
      if (['cmd', 'meta', 'win', 'super'].includes(l)) return platform === 'darwin' ? '⌘' : platform === 'win32' ? 'Win' : 'Super';
      if (l === 'ctrl') return platform === 'darwin' ? '⌃' : 'Ctrl';
      if (l === 'alt') return platform === 'darwin' ? '⌥' : 'Alt';
      if (l === 'shift') return platform === 'darwin' ? '⇧' : 'Shift';
      return k.trim();
    })
    .join(platform === 'darwin' ? '' : '+');
}

/** Re-renders on every animation frame, so it is kept apart from the rest of the pill. */
function LiveLevel({ isCommand }: { isCommand: boolean }) {
  const level = useAudioLevel(true);
  return (
    <>
      <span
        className={cn(
          'size-1.5 shrink-0 rounded-full animate-pulse-dot',
          level.speech || isCommand ? 'bg-mint-400 text-mint-400' : 'bg-red-400 text-red-400',
        )}
      />
      <Waveform bands={level.bands} active className="text-mint-400" height={20} barWidth={3} gap={3} />
    </>
  );
}

/** Floating dictation pill ("flow bar"). Lives in a transparent, click-through, non-focusable window. */
export function FloatingPill() {
  const state = useDictationState();
  const data = useAppData();
  const recording = state.phase === 'recording';
  const now = useNow(recording, 200);
  const [hover, setHover] = useState(false);
  const [copied, setCopied] = useState(false);
  const interactive = useRef(false);

  useEffect(() => {
    document.documentElement.classList.add('pill-root');
    return vf().dictation.onSound((s) => playSound(s));
  }, []);

  const setInteractive = (v: boolean) => {
    if (interactive.current === v) return;
    interactive.current = v;
    vf().pill.setInteractive(v);
  };

  // when the pill morphs away from under the cursor, make sure click-through is restored
  useEffect(() => {
    if (state.phase === 'transcribing' || state.phase === 'polishing') {
      setInteractive(false);
      setHover(false);
    }
  }, [state.phase]);

  useEffect(() => setCopied(false), [state.fallbackText]);

  const hoverProps = {
    onMouseEnter: () => {
      setHover(true);
      setInteractive(true);
    },
    onMouseLeave: () => {
      setHover(false);
      setInteractive(false);
    },
  };

  const platform = vf().platform;
  const ptt = prettyCombo(data?.settings.hotkeys.pushToTalk ?? 'Ctrl+Space', platform);
  const isCommand = state.mode === 'command';
  const accent = 'text-mint-400';
  const elapsed = state.startedAt ? now - state.startedAt : 0;

  let pill: ReactNode;
  let size: { w: number; h: number };

  switch (state.phase) {
    case 'recording':
      size = { w: 248, h: 42 };
      pill = (
        <div className="flex h-full w-full items-center gap-2 pl-1.5 pr-1.5 animate-pop">
          <button
            onClick={() => vf().dictation.cancel()}
            title="Cancel (Esc)"
            className="grid size-[30px] shrink-0 place-items-center rounded-full bg-white/[0.06] text-neutral-400 transition-colors hover:bg-white/[0.12] hover:text-neutral-100"
          >
            <X className="size-3.5" strokeWidth={2.5} />
          </button>
          <div className="flex min-w-0 flex-1 items-center justify-center gap-2.5">
            <LiveLevel isCommand={isCommand} />
            <span className="w-8 font-mono text-[11px] tabular-nums text-neutral-400">{formatDuration(elapsed)}</span>
            {state.handsFree && <Lock className="size-3 text-neutral-400" strokeWidth={2.5} />}
            {isCommand && <Wand2 className="size-3 text-mint-300" strokeWidth={2.5} />}
          </div>
          <button
            onClick={() => vf().dictation.stop()}
            title="Stop & insert"
            className={cn(
              'grid size-[30px] shrink-0 place-items-center rounded-full transition-all hover:scale-105',
              'bg-mint-400 text-mint-950',
            )}
          >
            <Check className="size-3.5" strokeWidth={3} />
          </button>
        </div>
      );
      break;
    case 'transcribing':
    case 'polishing':
      size = { w: 196, h: 34 };
      pill = (
        <div className="relative flex h-full w-full items-center justify-center gap-2 overflow-hidden">
          <div className="absolute inset-0 overflow-hidden rounded-full">
            <div
              className={cn(
                'absolute inset-y-0 w-1/2 animate-shimmer bg-gradient-to-r from-transparent to-transparent',
                'via-mint-400/20',
              )}
            />
          </div>
          <Sparkles className={cn('size-3.5', accent)} />
          <span className="text-[12px] font-medium text-neutral-200">
            {state.phase === 'transcribing' ? 'Transcribing…' : isCommand ? 'Rewriting…' : 'Polishing…'}
          </span>
        </div>
      );
      break;
    case 'done':
      size = { w: state.message ? 172 : 104, h: 30 };
      pill = (
        <div className="flex h-full w-full items-center justify-center gap-1.5 animate-pop">
          {state.message ? (
            <span className="text-[11.5px] text-neutral-400">{state.message}</span>
          ) : (
            <>
              <Check className="size-3.5 text-mint-400" strokeWidth={3} />
              <span className="text-[11.5px] font-medium text-neutral-300">Inserted</span>
            </>
          )}
        </div>
      );
      break;
    case 'error':
      size = { w: 56, h: 10 };
      pill = <div className="h-full w-full rounded-full bg-red-500/40" />;
      break;
    default:
      size = hover ? { w: 268, h: 32 } : { w: 56, h: 10 };
      pill = hover ? (
        <button
          onClick={() => vf().dictation.toggle()}
          className="flex h-full w-full items-center justify-center gap-2 text-[11.5px] text-neutral-300 animate-[fade-up_0.18s_ease-out]"
        >
          <Mic className="size-3.5 text-mint-300" />
          <span>
            Click or hold <span className="font-semibold text-neutral-100">{ptt}</span> to dictate
          </span>
        </button>
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <span className="h-[3px] w-6 rounded-full bg-white/25" />
        </div>
      );
  }

  return (
    <div className="flex h-screen w-screen select-none flex-col items-center justify-end pb-2">
      {state.phase === 'error' && (
        <div
          {...hoverProps}
          className="mb-2 flex max-w-[400px] items-center gap-2.5 rounded-xl border border-red-400/20 bg-[#111111]/95 py-2 pl-3 pr-2 shadow-[0_12px_32px_-8px_rgba(0,0,0,0.7)] backdrop-blur-xl animate-fade-up"
        >
          <AlertTriangle className="size-3.5 shrink-0 text-red-300" />
          <span className="line-clamp-2 text-[11.5px] leading-snug text-neutral-200">{state.message}</span>
          {/No speech model ready|Enter your API key/i.test(state.message) && (
            <button className="shrink-0 rounded-md bg-forest px-2 py-1 text-[11px] text-mint-300" onClick={() => vf().window.openModels()}>Open Models &amp; Cloud Setup</button>
          )}
          {state.fallbackText && (
            <button
              onClick={async () => {
                await vf().clipboard.copy(state.fallbackText!);
                setCopied(true);
              }}
              className="flex h-6 shrink-0 items-center gap-1 rounded-md bg-white/10 px-2 text-[11px] font-medium text-neutral-100 transition-colors hover:bg-white/15"
            >
              {copied ? <Check className="size-3 text-mint-400" /> : <Copy className="size-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          )}
          <button
            onClick={() => vf().dictation.toggle()}
            className="grid size-6 shrink-0 place-items-center rounded-md text-neutral-500 hover:bg-white/10 hover:text-neutral-200"
            title="Dismiss"
          >
            <X className="size-3" />
          </button>
        </div>
      )}
      <div
        {...hoverProps}
        style={{ width: size.w, height: size.h }}
        className={cn(
          'relative overflow-hidden rounded-full transition-[width,height,background-color,box-shadow] duration-300 ease-[cubic-bezier(0.2,0.9,0.25,1)]',
          state.phase === 'idle' && !hover
            ? 'bg-[#141414]/90 border border-white/[0.1]'
            : 'bg-[#111111]/95 border border-white/[0.09] shadow-[0_10px_30px_-6px_rgba(0,0,0,0.75)]',
          recording && 'ring-1 ring-mint-400/20',
          'backdrop-blur-xl',
        )}
      >
        {pill}
      </div>
    </div>
  );
}
