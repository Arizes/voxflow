import { Check, Copy, Loader2, Search, X } from 'lucide-react';
import {
  forwardRef,
  useEffect,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { vf } from '../lib/bridge';
import { cn } from '../lib/utils';

// ---------------- Button ----------------
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent';
type Size = 'sm' | 'md' | 'lg' | 'icon';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-zinc-100 text-zinc-900 hover:bg-white shadow-[0_1px_0_0_rgba(255,255,255,0.4)_inset]',
  secondary: 'bg-white/[0.05] text-zinc-200 hover:bg-white/[0.09] border border-white/[0.07]',
  ghost: 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05]',
  danger: 'bg-red-500/10 text-red-300 hover:bg-red-500/20 border border-red-500/20',
  accent:
    'bg-gradient-to-b from-emerald-400 to-emerald-500 text-emerald-950 hover:from-emerald-300 hover:to-emerald-400 shadow-[0_0_0_1px_rgba(16,185,129,0.4),0_8px_24px_-8px_rgba(16,185,129,0.6)]',
};
const SIZES: Record<Size, string> = {
  sm: 'h-7 px-2.5 text-xs gap-1.5 rounded-md',
  md: 'h-8 px-3 text-[13px] gap-2 rounded-lg',
  lg: 'h-10 px-4 text-sm gap-2 rounded-xl',
  icon: 'h-8 w-8 rounded-lg justify-center',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, icon, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      className={cn(
        'inline-flex items-center font-medium whitespace-nowrap transition-all duration-150 select-none',
        'disabled:opacity-40 disabled:pointer-events-none active:scale-[0.98]',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <Loader2 className="size-3.5 animate-spin" /> : icon}
      {children}
    </button>
  );
});

// ---------------- Card ----------------
export function Card({ className, children, ...rest }: { className?: string; children: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('glass rounded-2xl', className)} {...rest}>
      {children}
    </div>
  );
}

export function CardHeader({ title, description, actions, icon }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-5 pt-4 pb-3">
      <div className="flex items-start gap-3 min-w-0">
        {icon && <div className="mt-0.5 text-zinc-400">{icon}</div>}
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold text-zinc-100 tracking-tight">{title}</h3>
          {description && <p className="mt-0.5 text-xs text-zinc-500 leading-relaxed">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

// ---------------- Page header ----------------
export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-6 pb-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-50">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-[13px] text-zinc-500">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">{actions}</div>}
    </div>
  );
}

// ---------------- Inputs ----------------
const hasWidth = (c?: string) => !!c && /(^|\s)(w-|min-w-|max-w-)/.test(c);

const fieldBase =
  'rounded-lg bg-black/30 border border-white/[0.07] text-[13px] text-zinc-100 placeholder:text-zinc-600 transition-colors focus:outline-none focus:border-violet-400/50 focus:bg-black/40 focus:ring-2 focus:ring-violet-500/15';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cn(fieldBase, 'h-8 px-3', !hasWidth(className) && 'w-full', className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...rest },
  ref,
) {
  return <textarea ref={ref} className={cn(fieldBase, 'px-3 py-2 leading-relaxed resize-none', !hasWidth(className) && 'w-full', className)} {...rest} />;
});

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        fieldBase,
        !hasWidth(className) && 'w-full',
        'h-8 appearance-none pl-3 pr-8 bg-[length:12px] bg-[right_10px_center] bg-no-repeat',
        "bg-[url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2371717a' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")]",
        className,
      )}
      {...rest}
    >
      {children}
    </select>
  );
}

export function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-zinc-500" />
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="pl-8 w-64" />
      {value && (
        <button className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300" onClick={() => onChange('')}>
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

// ---------------- Toggle ----------------
export function Toggle({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 disabled:opacity-40',
        checked ? 'bg-emerald-500/90 shadow-[0_0_12px_-2px_rgba(16,185,129,0.6)]' : 'bg-white/10',
      )}
    >
      <span
        className={cn(
          'inline-block size-4 rounded-full bg-white shadow-sm transition-transform duration-200',
          checked ? 'translate-x-[18px]' : 'translate-x-0.5',
        )}
      />
    </button>
  );
}

// ---------------- Segmented ----------------
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = 'md',
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  size?: 'sm' | 'md';
}) {
  return (
    <div className="inline-flex rounded-lg bg-black/30 p-0.5 border border-white/[0.06]">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'rounded-md font-medium transition-all',
            size === 'sm' ? 'px-2 h-6 text-[11px]' : 'px-3 h-7 text-xs',
            value === o.value ? 'bg-white/10 text-zinc-50 shadow-sm' : 'text-zinc-500 hover:text-zinc-300',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------------- Misc ----------------
export function Badge({ children, tone = 'zinc', className }: { children: ReactNode; tone?: 'zinc' | 'emerald' | 'violet' | 'amber' | 'red' | 'sky'; className?: string }) {
  const tones = {
    zinc: 'bg-white/[0.05] text-zinc-400 border-white/[0.06]',
    emerald: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20',
    violet: 'bg-violet-500/10 text-violet-300 border-violet-500/20',
    amber: 'bg-amber-500/10 text-amber-300 border-amber-500/20',
    red: 'bg-red-500/10 text-red-300 border-red-500/20',
    sky: 'bg-sky-500/10 text-sky-300 border-sky-500/20',
  };
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md border px-1.5 py-px text-[10.5px] font-medium tracking-wide', tones[tone], className)}>
      {children}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-[5px] border border-white/10 border-b-white/5 bg-white/[0.06] px-1.5 font-mono text-[10.5px] text-zinc-300 shadow-[0_1px_0_rgba(0,0,0,0.4)]">
      {children}
    </kbd>
  );
}

export function KeyCombo({ combo }: { combo: string }) {
  const mac = vf().platform === 'darwin';
  const win = vf().platform === 'win32';
  const map = (k: string) => {
    const l = k.toLowerCase();
    if (['cmd', 'meta', 'win', 'super', 'command'].includes(l)) return mac ? '⌘' : win ? 'Win' : 'Super';
    if (l === 'ctrl' || l === 'control') return mac ? '⌃' : 'Ctrl';
    if (l === 'alt' || l === 'option') return mac ? '⌥' : 'Alt';
    if (l === 'shift') return mac ? '⇧' : 'Shift';
    if (l === 'escape' || l === 'esc') return 'Esc';
    return k;
  };
  return (
    <span className="inline-flex items-center gap-1">
      {combo
        .split('+')
        .filter(Boolean)
        .map((k, i) => (
          <Kbd key={i}>{map(k.trim())}</Kbd>
        ))}
    </span>
  );
}

export function CopyButton({ text, size = 'sm', label }: { text: string; size?: Size; label?: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1400);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <Button
      variant="ghost"
      size={label ? size : 'icon'}
      className={label ? undefined : 'h-7 w-7'}
      title="Copy"
      onClick={async (e) => {
        e.stopPropagation();
        await vf().clipboard.copy(text);
        setDone(true);
      }}
      icon={done ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
    >
      {label && (done ? 'Copied' : label)}
    </Button>
  );
}

export function EmptyState({ icon, title, description, action }: { icon: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-3 grid size-10 place-items-center rounded-xl border border-white/[0.06] bg-white/[0.03] text-zinc-500">{icon}</div>
      <p className="text-[13px] font-medium text-zinc-300">{title}</p>
      {description && <p className="mt-1 max-w-sm text-xs text-zinc-500">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn('block', className)}>
      <span className="mb-1.5 block text-[11.5px] font-medium text-zinc-400">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-zinc-600">{hint}</span>}
    </label>
  );
}

export function SettingRow({ title, description, children }: { title: ReactNode; description?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 px-5 py-3.5 border-t border-white/[0.04] first:border-t-0">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-zinc-200">{title}</div>
        {description && <div className="mt-0.5 text-xs text-zinc-500 leading-relaxed">{description}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function Modal({ open, onClose, title, children, footer, width = 'max-w-lg' }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; width?: string }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-6" onMouseDown={onClose}>
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm animate-[fade-up_0.15s_ease-out]" />
      <div
        className={cn('relative w-full animate-pop rounded-2xl border border-white/[0.08] bg-obsidian-850 shadow-2xl', width)}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.05] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-zinc-100">{title}</h3>
          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onClose} icon={<X className="size-4" />} />
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-white/[0.05] px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-4 animate-spin text-zinc-500', className)} />;
}
