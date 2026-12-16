import { ArrowRight, BookA, Download, Pencil, Plus, Sparkles, Trash2, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { AppData, DictionaryEntry } from '../../shared/types';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, SearchInput } from '../components/ui';
import { vf } from '../lib/bridge';
import { parseCsv, toCsv, uid } from '../lib/utils';

function EntryModal({ entry, onClose }: { entry: DictionaryEntry | null; onClose: () => void }) {
  const [word, setWord] = useState(entry?.word ?? '');
  const [aliases, setAliases] = useState((entry?.misheard_as ?? []).join(', '));
  const save = async () => {
    if (!word.trim()) return;
    await vf().data.upsertDictionary({
      id: entry?.id ?? uid(),
      word: word.trim(),
      misheard_as: aliases.split(',').map((a) => a.trim()).filter(Boolean),
      auto_learned: false,
      created_at: entry?.created_at,
    });
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={entry ? 'Edit word' : 'Add word'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!word.trim()}>Save</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Correct spelling" hint="Names, jargon, product terms, acronyms — exactly how they should be written.">
          <Input autoFocus value={word} onChange={(e) => setWord(e.target.value)} placeholder="kubectl" onKeyDown={(e) => e.key === 'Enter' && save()} />
        </Field>
        <Field label="Commonly misheard as" hint="Comma-separated phrases the ASR tends to produce instead.">
          <Input value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="cube control, cube cuddle" onKeyDown={(e) => e.key === 'Enter' && save()} />
        </Field>
        {word && aliases && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.05] bg-black/20 p-3 text-xs">
            {aliases.split(',').filter((a) => a.trim()).map((a, i) => (
              <span key={i} className="rounded-md bg-red-500/10 px-1.5 py-0.5 text-red-300/80 line-through">{a.trim()}</span>
            ))}
            <ArrowRight className="size-3 text-zinc-600" />
            <span className="rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-emerald-200">{word}</span>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function DictionaryPage({ data }: { data: AppData }) {
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<DictionaryEntry | null | 'new'>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return data.dictionary;
    return data.dictionary.filter((d) => d.word.toLowerCase().includes(q) || d.misheard_as.some((m) => m.toLowerCase().includes(q)));
  }, [data.dictionary, query]);

  const exportCsv = async () => {
    const rows = [['word', 'misheard_as', 'auto_learned'], ...data.dictionary.map((d) => [d.word, d.misheard_as.join('|'), d.auto_learned ? 'true' : 'false'])];
    const ok = await vf().files.saveText('voxflow-dictionary.csv', toCsv(rows));
    if (ok) setNotice(`Exported ${data.dictionary.length} words.`);
  };

  const importCsv = async () => {
    const text = await vf().files.openText([{ name: 'CSV', extensions: ['csv', 'txt'] }]);
    if (text == null) return;
    const rows = parseCsv(text);
    if (rows.length && rows[0][0]?.toLowerCase() === 'word') rows.shift();
    const existing = new Map(data.dictionary.map((d) => [d.word.toLowerCase(), d]));
    let added = 0;
    for (const [word, aliases = '', auto = ''] of rows) {
      if (!word?.trim()) continue;
      const prev = existing.get(word.trim().toLowerCase());
      const misheard = aliases.split(/[|;]/).map((a) => a.trim()).filter(Boolean);
      existing.set(word.trim().toLowerCase(), {
        id: prev?.id ?? uid(),
        word: word.trim(),
        misheard_as: [...new Set([...(prev?.misheard_as ?? []), ...misheard])],
        auto_learned: auto.trim() === 'true',
        created_at: prev?.created_at ?? Date.now(),
      });
      if (!prev) added++;
    }
    await vf().data.replaceDictionary([...existing.values()]);
    setNotice(`Imported ${rows.length} rows (${added} new words).`);
  };

  return (
    <div>
      <PageHeader
        title="Dictionary"
        description="Teach VoxFlow your vocabulary. Words here bias transcription and fix common mishearings before polishing."
        actions={
          <>
            <Button size="md" variant="ghost" icon={<Upload className="size-3.5" />} onClick={importCsv}>Import CSV</Button>
            <Button size="md" variant="ghost" icon={<Download className="size-3.5" />} onClick={exportCsv} disabled={!data.dictionary.length}>Export</Button>
            <Button size="md" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setEditing('new')}>Add word</Button>
          </>
        }
      />
      {notice && (
        <div className="mb-3 rounded-lg border border-emerald-500/15 bg-emerald-500/[0.06] px-3 py-2 text-xs text-emerald-200 animate-fade-up" onClick={() => setNotice(null)}>
          {notice}
        </div>
      )}
      <Card>
        <div className="flex items-center justify-between gap-4 px-5 py-3 border-b border-white/[0.05]">
          <SearchInput value={query} onChange={setQuery} placeholder="Search words or aliases…" />
          <span className="text-xs text-zinc-500">{data.dictionary.length} words</span>
        </div>
        {list.length === 0 ? (
          <EmptyState
            icon={<BookA className="size-4" />}
            title={query ? 'No matches' : 'Your dictionary is empty'}
            description={query ? undefined : 'Add names, acronyms and technical terms you use often.'}
            action={!query && <Button size="sm" variant="primary" onClick={() => setEditing('new')} icon={<Plus className="size-3.5" />}>Add first word</Button>}
          />
        ) : (
          <div className="divide-y divide-white/[0.04]">
            {list.map((d) => (
              <div key={d.id} className="group flex items-center gap-4 px-5 py-2.5 hover:bg-white/[0.015]">
                <div className="flex w-56 shrink-0 items-center gap-2">
                  <span className="selectable truncate font-medium text-zinc-100">{d.word}</span>
                  {d.auto_learned && (
                    <Badge tone="violet" className="shrink-0">
                      <Sparkles className="size-2.5" /> auto
                    </Badge>
                  )}
                </div>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  {d.misheard_as.length === 0 ? (
                    <span className="text-xs text-zinc-600">No aliases — used as a recognition hint</span>
                  ) : (
                    d.misheard_as.map((m, i) => (
                      <span key={i} className="rounded-md border border-white/[0.05] bg-white/[0.03] px-1.5 py-0.5 text-[11.5px] text-zinc-400">
                        “{m}”
                      </span>
                    ))
                  )}
                </div>
                <div className="flex shrink-0 gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditing(d)} icon={<Pencil className="size-3.5" />} />
                  <Button variant="ghost" size="icon" className="h-7 w-7 hover:text-red-300" onClick={() => vf().data.removeDictionary(d.id)} icon={<Trash2 className="size-3.5" />} />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
      {editing && <EntryModal entry={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}
