import { Keyboard } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { vf } from '../lib/bridge';
import { cn } from '../lib/utils';
import { KeyCombo } from './ui';

const MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Cmd'];

function keyName(e: KeyboardEvent): string | null {
  switch (e.key) {
    case 'Control':
      return 'Ctrl';
    case 'Alt':
    case 'AltGraph':
      return 'Alt';
    case 'Shift':
      return 'Shift';
    case 'Meta':
    case 'OS':
      return 'Cmd';
    case ' ':
      return 'Space';
    case 'Escape':
      return 'Escape';
  }
  if (/^F\d{1,2}$/.test(e.key)) return e.key;
  if (e.code.startsWith('Key')) return e.code.slice(3);
  if (e.code.startsWith('Digit')) return e.code.slice(5);
  if (e.code === 'Backquote') return 'Backquote';
  if (['Enter', 'Tab', 'Insert', 'Backspace', 'Delete'].includes(e.key)) return e.key;
  return null;
}

/**
 * Click, then press the shortcut. Supports modifier-only combos like Ctrl+Win.
 * Global hotkeys are suspended while recording so the combo doesn't trigger dictation.
 */
export function HotkeyRecorder({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [recording, setRecording] = useState(false);
  const [preview, setPreview] = useState<string[]>([]);
  const held = useRef(new Set<string>());
  const best = useRef<string[]>([]);

  useEffect(() => {
    if (!recording) return;
    void vf().hotkeys.suspend(true);
    held.current.clear();
    best.current = [];
    const order = (keys: Iterable<string>) => {
      const arr = [...keys];
      const mods = MOD_ORDER.filter((m) => arr.includes(m));
      const rest = arr.filter((k) => !MOD_ORDER.includes(k));
      return [...mods, ...rest];
    };
    const down = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const k = keyName(e);
      if (!k) return;
      if (k === 'Escape' && held.current.size === 0) {
        setRecording(false);
        return;
      }
      held.current.add(k);
      const combo = order(held.current);
      if (combo.length >= best.current.length) best.current = combo;
      setPreview(combo);
    };
    const up = (e: KeyboardEvent) => {
      e.preventDefault();
      const k = keyName(e);
      if (k) held.current.delete(k);
      if (held.current.size === 0 && best.current.length) {
        const combo = best.current;
        const valid = combo.length >= 2 || (combo.length === 1 && /^F\d+$/.test(combo[0]));
        if (valid) onChange(combo.join('+'));
        setRecording(false);
      }
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      void vf().hotkeys.suspend(false);
      setPreview([]);
    };
  }, [recording, onChange]);

  return (
    <button
      onClick={() => setRecording((r) => !r)}
      onBlur={() => setRecording(false)}
      className={cn(
        'flex h-8 min-w-[168px] items-center justify-between gap-3 rounded-lg border px-2.5 transition-all',
        recording
          ? 'border-violet-400/50 bg-violet-500/10 ring-2 ring-violet-500/15'
          : 'border-white/[0.07] bg-black/30 hover:border-white/15',
      )}
    >
      {recording ? (
        preview.length ? (
          <KeyCombo combo={preview.join('+')} />
        ) : (
          <span className="text-xs text-violet-300">Press shortcut…</span>
        )
      ) : (
        <KeyCombo combo={value} />
      )}
      <Keyboard className={cn('size-3.5', recording ? 'text-violet-300' : 'text-zinc-600')} />
    </button>
  );
}
