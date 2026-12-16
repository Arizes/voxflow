import { Mic, Pencil, Plus, TextQuote, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { AppData, Snippet } from '../../shared/types';
import { Button, Card, EmptyState, Field, Input, Modal, PageHeader, SearchInput, Textarea } from '../components/ui';
import { vf } from '../lib/bridge';
import { uid } from '../lib/utils';

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Mirrors the engine's boundary-aware, case-insensitive trigger expansion for live preview. */
function expand(sentence: string, trigger: string, expansion: string) {
  if (!trigger.trim()) return sentence;
  const re = new RegExp(`(^|\\b)${escapeRe(trigger.trim())}(\\b|$)`, 'gi');
  return sentence.replace(re, `$1${expansion}$2`);
}

function SnippetModal({ snippet, onClose }: { snippet: Snippet | null; onClose: () => void }) {
  const [trigger, setTrigger] = useState(snippet?.trigger ?? '');
  const [expansion, setExpansion] = useState(snippet?.expansion ?? '');
  const sample = trigger ? `Sure, here's ${trigger} so you can grab a slot` : '';
  const save = async () => {
    if (!trigger.trim() || !expansion) return;
    await vf().data.upsertSnippet({ id: snippet?.id ?? uid(), trigger: trigger.trim(), expansion, created_at: snippet?.created_at });
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={snippet ? 'Edit snippet' : 'New snippet'}
      width="max-w-xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!trigger.trim() || !expansion}>Save snippet</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="When I say" hint="A short spoken phrase. Matching is case-insensitive and respects word boundaries.">
          <Input autoFocus value={trigger} onChange={(e) => setTrigger(e.target.value)} placeholder="my calendar" />
        </Field>
        <Field label="Insert" hint="Inserted verbatim — the AI polisher never rewrites snippet bodies.">
          <Textarea rows={4} value={expansion} onChange={(e) => setExpansion(e.target.value)} placeholder="https://cal.com/your-name/30min" className="font-mono text-xs" />
        </Field>
        {trigger && expansion && (
          <div className="rounded-xl border border-white/[0.05] bg-[#171717] p-3">
            <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-neutral-500">
              <Mic className="size-3" /> Live preview
            </div>
            <p className="text-xs text-neutral-500">“{sample}”</p>
            <p className="selectable mt-1.5 whitespace-pre-wrap text-[13px] text-neutral-100">{expand(sample, trigger, expansion)}</p>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function SnippetsPage({ data }: { data: AppData }) {
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Snippet | null | 'new'>(null);
  const [tryText, setTryText] = useState('');

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? data.snippets.filter((s) => `${s.trigger} ${s.expansion}`.toLowerCase().includes(q)) : data.snippets;
  }, [data.snippets, query]);

  const preview = useMemo(
    () => data.snippets.reduce((acc, s) => expand(acc, s.trigger, s.expansion), tryText),
    [data.snippets, tryText],
  );

  return (
    <div>
      <PageHeader
        title="Snippets"
        description="Voice shortcuts for things you type often — links, addresses, sign-offs, boilerplate. Say the trigger, get the full text."
        actions={<Button variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setEditing('new')}>New snippet</Button>}
      />

      <Card className="mb-4 p-4">
        <div className="mb-2 text-[11.5px] font-medium text-neutral-400">Try your snippets</div>
        <Input value={tryText} onChange={(e) => setTryText(e.target.value)} placeholder="Type a sentence containing a trigger, e.g. “book time on my calendar please”" />
        {tryText && <p className="selectable mt-2.5 whitespace-pre-wrap px-1 text-[13px] text-neutral-100 animate-fade-up">{preview}</p>}
      </Card>

      <Card>
        <div className="flex items-center justify-between gap-4 border-b border-white/[0.05] px-5 py-3">
          <SearchInput value={query} onChange={setQuery} placeholder="Search snippets…" />
          <span className="text-xs text-neutral-500">{data.snippets.length} snippets</span>
        </div>
        {list.length === 0 ? (
          <EmptyState
            icon={<TextQuote className="size-4" />}
            title={query ? 'No matches' : 'No snippets yet'}
            description={query ? undefined : 'Create one for your calendar link, email signature or address.'}
          />
        ) : (
          <div className="grid grid-cols-2 gap-3 p-4">
            {list.map((s) => (
              <div key={s.id} className="group rounded-xl border border-white/[0.05] bg-[#171717] p-3.5 transition-colors hover:border-white/10">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Mic className="size-3.5 text-mint-400/80" />
                    <span className="font-medium text-neutral-100">“{s.trigger}”</span>
                  </div>
                  <div className="flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                    <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => setEditing(s)} icon={<Pencil className="size-3" />} />
                    <Button variant="ghost" size="icon" className="h-6 w-6 hover:text-red-300" onClick={() => vf().data.removeSnippet(s.id)} icon={<Trash2 className="size-3" />} />
                  </div>
                </div>
                <p className="selectable mt-2 line-clamp-3 whitespace-pre-wrap break-all font-mono text-[11.5px] leading-relaxed text-neutral-400">{s.expansion}</p>
              </div>
            ))}
          </div>
        )}
      </Card>
      {editing && <SnippetModal snippet={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}
