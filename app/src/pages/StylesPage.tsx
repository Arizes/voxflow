import { AppWindow, Code2, Crosshair, Mail, MessageCircle, MessagesSquare, Plus, Sparkles, Terminal, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import {
  CATEGORIES,
  STYLES,
  type ActiveWindowInfo,
  type AppCategory,
  type AppData,
  type AppOverride,
  type StyleId,
  type StyleRules,
} from '../../shared/types';
import { Badge, Button, Card, CardHeader, Input, PageHeader, Select } from '../components/ui';
import { vf } from '../lib/bridge';
import { categoryLabel, cn, uid } from '../lib/utils';

const ICONS: Record<AppCategory, ReactNode> = {
  email: <Mail className="size-4" />,
  work_messaging: <MessagesSquare className="size-4" />,
  personal_messaging: <MessageCircle className="size-4" />,
  code: <Code2 className="size-4" />,
  ai_terminal: <Terminal className="size-4" />,
  other: <AppWindow className="size-4" />,
};

const EXAMPLES: Record<AppCategory, { raw: string; out: Record<StyleId, string> }> = {
  email: {
    raw: 'hi sarah um just checking if you got the contract actually the revised contract i sent yesterday let me know thanks',
    out: {
      formal: 'Hi Sarah,\n\nJust checking whether you received the revised contract I sent yesterday. Please let me know.\n\nThanks,',
      casual: 'Hi Sarah, just checking if you got the revised contract I sent yesterday. Let me know, thanks!',
      very_casual: 'hi sarah just checking if you got the revised contract i sent yesterday, lmk thanks',
      excited: 'Hi Sarah! Just checking if you got the revised contract I sent yesterday — let me know, thanks so much!',
      code: 'Hi Sarah, just checking if you got the revised contract I sent yesterday. Let me know, thanks',
      raw: 'hi sarah um just checking if you got the contract actually the revised contract i sent yesterday let me know thanks',
    },
  },
  work_messaging: {
    raw: 'so the deploy is blocked uh because the migration failed can someone from infra take a look',
    out: {
      formal: 'The deploy is blocked because the migration failed. Could someone from Infra take a look?',
      casual: 'The deploy is blocked because the migration failed — can someone from infra take a look?',
      very_casual: 'deploy is blocked bc the migration failed, can someone from infra take a look?',
      excited: 'Heads up! The deploy is blocked because the migration failed — can someone from infra take a look?',
      code: 'deploy blocked: migration failed. can someone from infra take a look?',
      raw: 'so the deploy is blocked uh because the migration failed can someone from infra take a look',
    },
  },
  personal_messaging: {
    raw: 'yeah dinner sounds great um see you at seven no wait eight',
    out: {
      formal: 'Yes, dinner sounds great. See you at eight.',
      casual: 'Yeah, dinner sounds great! See you at 8.',
      very_casual: 'yeah dinner sounds great, see you at 8',
      excited: 'Yes!! Dinner sounds amazing — see you at 8!',
      code: 'yeah dinner sounds great, see you at 8',
      raw: 'yeah dinner sounds great um see you at seven no wait eight',
    },
  },
  code: {
    raw: 'rename the function get user to fetch user profile and um add a null check',
    out: {
      formal: 'Rename the function getUser to fetchUserProfile and add a null check.',
      casual: 'Rename the function getUser to fetchUserProfile and add a null check.',
      very_casual: 'rename getUser to fetchUserProfile and add a null check',
      excited: 'Rename getUser to fetchUserProfile and add a null check!',
      code: 'rename getUser to fetchUserProfile and add a null check',
      raw: 'rename the function get user to fetch user profile and um add a null check',
    },
  },
  ai_terminal: {
    raw: 'write a python script that um reads a csv and plots the second column',
    out: {
      formal: 'Write a Python script that reads a CSV file and plots the second column.',
      casual: 'Write a Python script that reads a CSV and plots the second column.',
      very_casual: 'write a python script that reads a csv and plots the second column',
      excited: 'Write a Python script that reads a CSV and plots the second column!',
      code: 'write a python script that reads a csv and plots the second column',
      raw: 'write a python script that um reads a csv and plots the second column',
    },
  },
  other: {
    raw: 'first buy milk second call the plumber third uh book flights',
    out: {
      formal: '1. Buy milk.\n2. Call the plumber.\n3. Book flights.',
      casual: '1. Buy milk\n2. Call the plumber\n3. Book flights',
      very_casual: '- buy milk\n- call the plumber\n- book flights',
      excited: '1. Buy milk!\n2. Call the plumber!\n3. Book flights!',
      code: '- buy milk\n- call the plumber\n- book flights',
      raw: 'first buy milk second call the plumber third uh book flights',
    },
  },
};

function CategoryCard({ category, style, onChange }: { category: (typeof CATEGORIES)[number]; style: StyleId; onChange: (s: StyleId) => void }) {
  const ex = EXAMPLES[category.id];
  return (
    <Card className="flex flex-col">
      <CardHeader title={category.label} description={category.hint} icon={ICONS[category.id]} />
      <div className="flex flex-wrap gap-1 px-5">
        {STYLES.map((s) => (
          <button
            key={s.id}
            onClick={() => onChange(s.id)}
            title={s.description}
            className={cn(
              'h-7 rounded-lg border px-2.5 text-xs font-medium transition-all',
              style === s.id
                ? 'border-violet-400/40 bg-violet-500/15 text-violet-100 shadow-[0_0_16px_-6px_rgba(139,92,246,0.7)]'
                : 'border-white/[0.06] bg-white/[0.02] text-zinc-400 hover:border-white/15 hover:text-zinc-200',
            )}
          >
            {s.label}
          </button>
        ))}
      </div>
      <div className="mt-4 flex-1 space-y-2 px-5 pb-5">
        <div className="rounded-lg bg-black/25 px-3 py-2 text-xs italic leading-relaxed text-zinc-500">“{ex.raw}”</div>
        <div key={style} className="selectable whitespace-pre-wrap rounded-lg border border-emerald-500/10 bg-emerald-500/[0.035] px-3 py-2 text-[13px] leading-relaxed text-zinc-100 animate-fade-up">
          {ex.out[style]}
        </div>
      </div>
    </Card>
  );
}

export function StylesPage({ data }: { data: AppData }) {
  const rules = data.styleRules;
  const [countdown, setCountdown] = useState<number | null>(null);
  const [detected, setDetected] = useState<ActiveWindowInfo | null>(null);

  const save = (next: StyleRules) => vf().data.setStyleRules(next);
  const setCategory = (c: AppCategory, s: StyleId) => save({ ...rules, categories: { ...rules.categories, [c]: s } });
  const setOverride = (id: string, patch: Partial<AppOverride>) =>
    save({ ...rules, appOverrides: rules.appOverrides.map((o) => (o.id === id ? { ...o, ...patch } : o)) });
  const addOverride = (o?: Partial<AppOverride>) =>
    save({ ...rules, appOverrides: [...rules.appOverrides, { id: uid(), match: '', ...o }] });
  const removeOverride = (id: string) => save({ ...rules, appOverrides: rules.appOverrides.filter((o) => o.id !== id) });

  useEffect(() => {
    if (countdown === null) return;
    if (countdown === 0) {
      vf().context.detect().then((d) => {
        setDetected(d);
        setCountdown(null);
      });
      return;
    }
    const t = setTimeout(() => setCountdown((c) => (c === null ? null : c - 1)), 1000);
    return () => clearTimeout(t);
  }, [countdown]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Styles & Apps"
        description="VoxFlow detects the app you're dictating into and adapts tone and formatting. Pick a style per category, then fine-tune individual apps."
      />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
        {CATEGORIES.map((c) => (
          <CategoryCard key={c.id} category={c} style={rules.categories[c.id]} onChange={(s) => setCategory(c.id, s)} />
        ))}
      </div>

      <Card>
        <CardHeader
          title="Per-app overrides"
          description="Match by process name or window title (case-insensitive substring). Overrides win over the category style."
          icon={<Sparkles className="size-4" />}
          actions={
            <>
              <Button size="sm" variant="ghost" icon={<Crosshair className="size-3.5" />} onClick={() => setCountdown(3)} disabled={countdown !== null}>
                {countdown !== null ? `Switch to an app… ${countdown}` : 'Detect active app'}
              </Button>
              <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => addOverride()}>
                Add override
              </Button>
            </>
          }
        />
        {detected && (
          <div className="mx-5 mb-3 flex items-center gap-3 rounded-xl border border-violet-500/15 bg-violet-500/[0.05] px-3 py-2.5 text-xs animate-fade-up">
            <div className="min-w-0 flex-1">
              <div className="font-medium text-zinc-100">{detected.app_name || 'Unknown process'}</div>
              <div className="truncate text-zinc-500">{detected.window_title || '(no title)'}</div>
            </div>
            <Badge>{categoryLabel(detected.category)}</Badge>
            <Badge tone="violet">{STYLES.find((s) => s.id === detected.style)?.label}</Badge>
            <Badge tone="sky">paste {detected.pasteChord}</Badge>
            <Button size="sm" variant="secondary" onClick={() => { addOverride({ match: detected.app_name, category: detected.category }); setDetected(null); }}>
              Add override
            </Button>
          </div>
        )}
        <div className="px-5 pb-4">
          {rules.appOverrides.length === 0 ? (
            <p className="py-6 text-center text-xs text-zinc-600">No overrides. Category styles apply to every app.</p>
          ) : (
            <div className="overflow-hidden rounded-xl border border-white/[0.05]">
              <div className="grid grid-cols-[1.4fr_1fr_1fr_1fr_36px] gap-2 bg-white/[0.02] px-3 py-2 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500">
                <span>App / title contains</span>
                <span>Category</span>
                <span>Style</span>
                <span>Paste chord</span>
                <span />
              </div>
              {rules.appOverrides.map((o) => (
                <div key={o.id} className="grid grid-cols-[1.4fr_1fr_1fr_1fr_36px] items-center gap-2 border-t border-white/[0.04] px-3 py-2">
                  <Input defaultValue={o.match} placeholder="slack, Code.exe, Gmail…" onBlur={(e) => e.target.value !== o.match && setOverride(o.id, { match: e.target.value })} />
                  <Select value={o.category ?? ''} onChange={(e) => setOverride(o.id, { category: (e.target.value || undefined) as AppCategory | undefined })}>
                    <option value="">Auto-detect</option>
                    {CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>{c.label}</option>
                    ))}
                  </Select>
                  <Select value={o.style ?? ''} onChange={(e) => setOverride(o.id, { style: (e.target.value || undefined) as StyleId | undefined })}>
                    <option value="">From category</option>
                    {STYLES.map((s) => (
                      <option key={s.id} value={s.id}>{s.label}</option>
                    ))}
                  </Select>
                  <Select value={o.pasteChord ?? ''} onChange={(e) => setOverride(o.id, { pasteChord: e.target.value || undefined })}>
                    <option value="">Default</option>
                    <option value="Ctrl+V">Ctrl+V</option>
                    <option value="Ctrl+Shift+V">Ctrl+Shift+V</option>
                    <option value="Shift+Insert">Shift+Insert</option>
                    <option value="Cmd+V">Cmd+V</option>
                  </Select>
                  <Button variant="ghost" size="icon" className="h-8 w-8 hover:text-red-300" onClick={() => removeOverride(o.id)} icon={<Trash2 className="size-3.5" />} />
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
