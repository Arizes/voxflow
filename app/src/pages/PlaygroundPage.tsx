import { FlaskConical, Loader2, Mic, Plus, Sparkles, Square, Trash2, Wand2 } from 'lucide-react';
import { useState } from 'react';
import {
  CATEGORIES,
  STYLES,
  type AppCategory,
  type AppData,
  type DictationMode,
  type EngineStatus,
  type PolishProvider,
  type PolishResponse,
  type StyleId,
} from '../../shared/types';
import { DiffView, SideBySide } from '../components/DiffView';
import { Badge, Button, Card, CardHeader, Field, Input, KeyCombo, Modal, PageHeader, Segmented, Select, Textarea } from '../components/ui';
import { Waveform } from '../components/Waveform';
import { useAudioLevel, useDictationState, vf } from '../lib/bridge';
import { cn, uid } from '../lib/utils';

const SAMPLES = [
  'um book the meeting for monday actually make that tuesday',
  'so i think we should uh we should ship it on friday no wait thursday',
  'first buy milk second call the plumber third book flights',
  'hey can you send me the the deck new paragraph also my calendar',
  'i actually liked the movie it was really really good',
];

const PROVIDERS: { value: PolishProvider; label: string }[] = [
  { value: 'deterministic', label: 'Built-in' },
  { value: 'ollama', label: 'Ollama' },
  { value: 'openai_compatible', label: 'OpenAI-compatible' },
];

function TransformModal({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [instruction, setInstruction] = useState('');
  const save = async () => {
    await vf().data.upsertTransform({ id: uid(), name, instruction, builtin: false });
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="New transform"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!name.trim() || !instruction.trim()}>Create</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Name">
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Friendly reply" />
        </Field>
        <Field label="Instruction" hint="Applied to the selected text in Command Mode.">
          <Textarea rows={4} value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="Rewrite as a warm, friendly reply. Keep it under 3 sentences." />
        </Field>
      </div>
    </Modal>
  );
}

export function PlaygroundPage({ data, status }: { data: AppData; status: EngineStatus | null }) {
  const [mode, setMode] = useState<DictationMode>('dictation');
  const [raw, setRaw] = useState(SAMPLES[0]);
  const [category, setCategory] = useState<AppCategory>('work_messaging');
  const [style, setStyle] = useState<StyleId>(data.styleRules.categories.work_messaging);
  const [provider, setProvider] = useState<PolishProvider>(data.settings.polishing.provider);
  const [transformId, setTransformId] = useState(data.transforms[0]?.id ?? '');
  const [customInstruction, setCustomInstruction] = useState('');
  const [result, setResult] = useState<PolishResponse | null>(null);
  const [roundtrip, setRoundtrip] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);

  const dict = useDictationState();
  const recording = dict.phase === 'recording' && dict.source === 'hub';
  const transcribing = (dict.phase === 'transcribing' || dict.phase === 'polishing') && dict.source === 'hub';
  const level = useAudioLevel(recording);
  const connected = status?.connection === 'connected';

  const transform = data.transforms.find((t) => t.id === transformId);
  const instruction = customInstruction.trim() || transform?.instruction || '';

  const polish = async (text = raw) => {
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    const t0 = performance.now();
    const r = await vf().engine.request<PolishResponse>('POST', '/polish', {
      raw_text: text,
      app_context: {
        app_name: 'VoxFlow Playground',
        window_title: 'Playground',
        category,
        style,
        selected_text: mode === 'command' ? text : '',
        text_before_cursor: '',
        text_after_cursor: '',
      },
      dictionary: data.dictionary.map((d) => ({ word: d.word, misheard_as: d.misheard_as })),
      snippets: data.snippets.map((s) => ({ trigger: s.trigger, expansion: s.expansion })),
      polishing: { ...data.settings.polishing, enabled: true, provider },
      mode,
      instruction: mode === 'command' ? instruction : '',
    });
    setRoundtrip(Math.round(performance.now() - t0));
    setBusy(false);
    if (r.ok && r.data) setResult(r.data);
    else setError(r.error ?? 'Polish failed');
  };

  const toggleDictate = async () => {
    if (recording) {
      const r = await vf().dictation.stop({ inject: false });
      if (r.ok && r.response) {
        setRaw(r.response.raw_text);
        void polish(r.response.raw_text);
      } else if (r.error) setError(r.error);
      return;
    }
    setError(null);
    const r = await vf().dictation.start({ source: 'hub', handsFree: true });
    if (!r.ok) setError(r.error ?? 'Could not start recording');
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Command Mode & Playground"
        description="Test the polishing pipeline on messy speech, or try Command Mode transforms on text. Nothing here is pasted anywhere."
        actions={
          <div className="flex items-center gap-2 text-xs text-neutral-500">
            Select text anywhere, hold <KeyCombo combo={data.settings.hotkeys.commandMode} />
          </div>
        }
      />

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-white/[0.05] px-5 py-3">
          <Segmented
            value={mode}
            onChange={(m) => {
              setMode(m);
              setResult(null);
            }}
            options={[
              { value: 'dictation', label: <span className="flex items-center gap-1.5"><Sparkles className="size-3" />Dictation polish</span> },
              { value: 'command', label: <span className="flex items-center gap-1.5"><Wand2 className="size-3" />Command transform</span> },
            ]}
          />
          <div className="h-5 w-px bg-white/[0.06]" />
          <Select
            value={category}
            onChange={(e) => {
              const c = e.target.value as AppCategory;
              setCategory(c);
              setStyle(data.styleRules.categories[c]);
            }}
            className="w-44"
          >
            {CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
          </Select>
          <Select value={style} onChange={(e) => setStyle(e.target.value as StyleId)} className="w-36">
            {STYLES.map((s) => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </Select>
          <Segmented size="sm" value={provider} onChange={setProvider} options={PROVIDERS} />
        </div>

        {mode === 'command' && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-white/[0.05] px-5 py-3">
            {data.transforms.map((t) => (
              <div key={t.id} className="group relative">
                <button
                  onClick={() => {
                    setTransformId(t.id);
                    setCustomInstruction('');
                  }}
                  title={t.instruction}
                  className={cn(
                    'h-7 rounded-lg border px-2.5 text-xs font-medium transition-all',
                    transformId === t.id && !customInstruction
                      ? 'border-mint-400/40 bg-forest text-mint-100'
                      : 'border-white/[0.06] bg-white/[0.02] text-neutral-400 hover:text-neutral-200',
                  )}
                >
                  {t.name}
                </button>
                {!t.builtin && (
                  <button
                    onClick={() => vf().data.removeTransform(t.id)}
                    className="absolute -right-1.5 -top-1.5 hidden size-4 place-items-center rounded-full bg-neutral-800 text-neutral-400 hover:text-red-300 group-hover:grid"
                  >
                    <Trash2 className="size-2.5" />
                  </button>
                )}
              </div>
            ))}
            <Button size="sm" variant="ghost" icon={<Plus className="size-3" />} onClick={() => setCreating(true)}>
              Custom
            </Button>
            <Input
              value={customInstruction}
              onChange={(e) => setCustomInstruction(e.target.value)}
              placeholder="…or type a one-off instruction, e.g. “make it sound more confident”"
              className="ml-auto w-[340px]"
            />
          </div>
        )}

        <div className="grid grid-cols-[1fr_auto] gap-4 p-5">
          <div>
            <Textarea
              rows={4}
              value={raw}
              onChange={(e) => setRaw(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void polish();
              }}
              placeholder={mode === 'command' ? 'Paste the text you want to transform…' : 'Type or dictate messy speech…'}
              className="text-[13.5px]"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {SAMPLES.map((s) => (
                <button
                  key={s}
                  onClick={() => setRaw(s)}
                  className="max-w-[260px] truncate rounded-md border border-white/[0.05] bg-white/[0.02] px-2 py-0.5 text-[11px] text-neutral-500 transition-colors hover:border-white/10 hover:text-neutral-300"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
          <div className="flex w-36 flex-col gap-2">
            <Button variant="accent" size="lg" onClick={() => polish()} loading={busy} disabled={!connected || !raw.trim()} icon={mode === 'command' ? <Wand2 className="size-4" /> : <Sparkles className="size-4" />}>
              {mode === 'command' ? 'Transform' : 'Polish'}
            </Button>
            <Button
              size="lg"
              variant={recording ? 'danger' : 'secondary'}
              onClick={toggleDictate}
              disabled={!connected || transcribing}
              icon={transcribing ? <Loader2 className="size-4 animate-spin" /> : recording ? <Square className="size-3.5 fill-current" /> : <Mic className="size-4" />}
            >
              {recording ? 'Stop' : transcribing ? 'Working…' : 'Dictate'}
            </Button>
            {recording && <Waveform bands={level.bands} active className="mx-auto text-mint-300" height={22} />}
            <span className="text-center text-[10.5px] text-neutral-600">Ctrl+Enter to run</span>
          </div>
        </div>
      </Card>

      {error && <div className="rounded-xl border border-red-500/20 bg-red-500/[0.06] px-4 py-3 text-xs text-red-200 animate-fade-up">{error}</div>}

      {result ? (
        <Card className="animate-fade-up">
          <CardHeader
            title="Result"
            icon={<FlaskConical className="size-4" />}
            actions={
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone="teal">engine {result.polish_latency_ms} ms</Badge>
                {roundtrip !== null && <Badge tone="sky">round-trip {roundtrip} ms</Badge>}
                <Badge tone="mint">{result.fixes_count} fixes</Badge>
                <Badge>{result.polishing_provider_used}</Badge>
                {!result.polishing_applied && <Badge tone="amber">not applied</Badge>}
                {result.fallback_reason && <Badge tone="amber">fallback: {result.fallback_reason}</Badge>}
                {result.press_enter && <Badge tone="sky">press enter</Badge>}
              </div>
            }
          />
          <div className="space-y-4 px-5 pb-5">
            <SideBySide raw={result.raw_text} polished={result.polished_text} />
            <div className="rounded-xl border border-white/[0.05] bg-[#171717] p-3">
              <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-neutral-500">Diff</div>
              <DiffView raw={result.raw_text} polished={result.polished_text} />
            </div>
          </div>
        </Card>
      ) : (
        !error && (
          <div className="rounded-2xl border border-dashed border-white/[0.06] px-6 py-10 text-center text-xs text-neutral-600">
            {connected ? 'Run Polish to see raw vs polished output, latency and fixes.' : 'Engine offline — start it from Models & Engine.'}
          </div>
        )
      )}
      {creating && <TransformModal onClose={() => setCreating(false)} />}
    </div>
  );
}
