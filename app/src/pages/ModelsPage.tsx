import { CloudSetup } from '../components/CloudSetup';
import { BookOpen, Check, Cloud, Cpu, Download, Gauge, Globe, HardDrive, Loader2, Play, RefreshCw, RotateCw, Scale, Server, Sparkles, Target, Trash2, Zap } from 'lucide-react';
import { useState } from 'react';
import type { AppData, AsrBackendId, EngineModel, EngineStatus, PolishProvider, PolishResponse } from '../../shared/types';
import { Badge, Button, Card, CardHeader, Field, Input, PageHeader, Spinner, Toggle } from '../components/ui';
import { useModels, vf } from '../lib/bridge';
import { cn } from '../lib/utils';

type Tier = 'cpu' | 'accuracy';
type Runtime = 'sherpa-onnx' | 'onnx-asr' | 'faster-whisper';

interface ModelInfo {
  id: Exclude<AsrBackendId, 'cloud' | 'deepgram'>;
  name: string;
  runtime: Runtime;
  license: string;
  size_mb: number;
  languages: string;
  tier: Tier;
  recommended?: boolean;
  hotwords?: boolean;
  description: string;
}

/**
 * The 2026 local lineup, in display order. The engine's /models catalog is authoritative for
 * install/download state and overrides runtime/size/licence when it reports a model. Entries the
 * running engine does not know yet still render (download disabled) so the full lineup is visible.
 */
const LOCAL_MODELS: ModelInfo[] = [
  {
    id: 'parakeet-ultra',
    name: 'Parakeet Ultra 0.6B',
    runtime: 'sherpa-onnx',
    license: 'CC BY 4.0',
    size_mb: 690,
    languages: '25 European languages + English',
    tier: 'cpu',
    recommended: true,
    description: 'Best all-round default: near real-time on CPU, with punctuation and capitalization.',
  },
  {
    id: 'cohere-transcribe-nano',
    name: 'Cohere Transcribe 2.0 Nano',
    runtime: 'onnx-asr',
    license: 'Apache 2.0',
    size_mb: 420,
    languages: '14 languages',
    tier: 'cpu',
    description: 'Compact Cohere model tuned for fast CPU dictation on laptops.',
  },
  {
    id: 'cohere-transcribe',
    name: 'Cohere Transcribe 2.1B',
    runtime: 'onnx-asr',
    license: 'Apache 2.0',
    size_mb: 2100,
    languages: '14 languages',
    tier: 'accuracy',
    description: 'Top open-leaderboard accuracy. Best with a GPU or a fast multi-core CPU.',
  },
  {
    id: 'qwen3-asr-0.6b',
    name: 'Qwen3-ASR 0.6B',
    runtime: 'sherpa-onnx',
    license: 'Apache 2.0',
    size_mb: 940,
    languages: '30+ languages & dialects',
    tier: 'cpu',
    hotwords: true,
    description: 'Multilingual ASR with an LLM decoder and contextual biasing.',
  },
  {
    id: 'qwen3-asr-1.7b',
    name: 'Qwen3-ASR 1.7B',
    runtime: 'sherpa-onnx',
    license: 'Apache 2.0',
    size_mb: 2400,
    languages: '30+ languages & dialects',
    tier: 'accuracy',
    hotwords: true,
    description: 'Higher-accuracy Qwen3-ASR; strongest on names, jargon and accented speech.',
  },
  {
    id: 'parakeet-v3',
    name: 'NVIDIA Parakeet TDT 0.6B v3',
    runtime: 'onnx-asr',
    license: 'CC BY 4.0',
    size_mb: 666,
    languages: '25 European languages + English',
    tier: 'cpu',
    description: 'Proven INT8 ONNX model (~0.4 s for 3 s of audio on CPU).',
  },
  {
    id: 'parakeet-v2',
    name: 'NVIDIA Parakeet TDT 0.6B v2',
    runtime: 'onnx-asr',
    license: 'CC BY 4.0',
    size_mb: 653,
    languages: 'English',
    tier: 'cpu',
    description: 'English-only Parakeet; very fast and accurate for English dictation.',
  },
  {
    id: 'whisper-turbo',
    name: 'OpenAI Whisper Large-v3-Turbo',
    runtime: 'faster-whisper',
    license: 'MIT',
    size_mb: 1620,
    languages: '99+ languages',
    tier: 'accuracy',
    description: 'Broadest language coverage via CTranslate2. Slower on CPU.',
  },
  {
    id: 'whisper-small',
    name: 'OpenAI Whisper Small',
    runtime: 'faster-whisper',
    license: 'MIT',
    size_mb: 484,
    languages: '99+ languages',
    tier: 'cpu',
    description: 'Lightweight multilingual fallback for older machines.',
  },
];

const LOCAL_BACKENDS: AsrBackendId[] = LOCAL_MODELS.map((m) => m.id);
const INFO = new Map<string, ModelInfo>(LOCAL_MODELS.map((m) => [m.id, m]));

type DisplayModel = EngineModel & { available: boolean; info?: ModelInfo };

function mergeCatalog(engine: EngineModel[]): DisplayModel[] {
  const byId = new Map(engine.map((m) => [m.id, m]));
  const known: DisplayModel[] = LOCAL_MODELS.map((info) => {
    const e = byId.get(info.id);
    const base: EngineModel = {
      id: info.id,
      name: info.name,
      backend: info.runtime,
      languages: info.languages,
      size_mb: info.size_mb,
      license: info.license,
      recommended: !!info.recommended,
      installed: false,
      downloading: false,
      download_progress: 0,
      description: info.description,
    };
    // Engine is the source of truth; the lineup's Recommended flag stays consistent in the UI.
    return { ...base, ...e, recommended: !!info.recommended, available: !!e, info };
  });
  const extra = engine.filter((m) => !INFO.has(m.id)).map((m) => ({ ...m, available: true }));
  return [...known, ...extra];
}

const CLOUD_PRESETS = [
  { label: 'Groq', base: 'https://api.groq.com/openai/v1', asr: 'whisper-large-v3-turbo', llm: 'llama-3.1-8b-instant' },
  { label: 'OpenRouter', base: 'https://openrouter.ai/api/v1', asr: '', llm: 'qwen/qwen3-8b' },
  { label: 'OpenAI', base: 'https://api.openai.com/v1', asr: 'gpt-4o-mini-transcribe', llm: 'gpt-4.1-mini' },
  { label: 'Cerebras', base: 'https://api.cerebras.ai/v1', asr: '', llm: 'llama3.1-8b' },
];

function ModelCard({
  m,
  active,
  onActivate,
  onRefresh,
  setError,
}: {
  m: DisplayModel;
  active: boolean;
  onActivate: (id: string) => Promise<void>;
  onRefresh: () => void;
  setError: (e: string | null) => void;
}) {
  const [busy, setBusy] = useState<'download' | 'load' | 'delete' | null>(null);
  const pct = Math.round((m.download_progress ?? 0) * 100);

  const download = async () => {
    setBusy('download');
    const r = await vf().engine.request('POST', `/models/${encodeURIComponent(m.id)}/download`);
    setBusy(null);
    if (!r.ok) setError(r.error ?? 'Download failed');
    onRefresh();
  };
  const load = async () => {
    setBusy('load');
    await onActivate(m.id);
    setBusy(null);
  };
  const remove = async () => {
    setBusy('delete');
    const r = await vf().engine.request('DELETE', `/models/${encodeURIComponent(m.id)}`);
    setBusy(null);
    if (!r.ok) setError(r.error ?? 'Delete failed');
    onRefresh();
  };

  return (
    <div
      className={cn(
        'relative rounded-2xl border p-4 transition-all',
        active ? 'border-mint-500/30 bg-forest/40' : 'border-white/[0.06] bg-white/[0.015]',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h4 className="text-[13.5px] font-semibold text-neutral-100">{m.name}</h4>
            {m.recommended && (
              <Badge tone="mint">
                <Sparkles className="size-2.5" /> Recommended
              </Badge>
            )}
            {active && <Badge tone="mint"><Check className="size-2.5" /> Active</Badge>}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-neutral-500">{m.description}</p>
          {m.info?.hotwords && (
            <p className="mt-1.5 flex items-center gap-1 text-[11px] text-lilac">
              <BookOpen className="size-3" /> Personal Dictionary words are passed as hotwords for biasing.
            </p>
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Badge><HardDrive className="size-2.5" /> {m.size_mb >= 1000 ? `${(m.size_mb / 1000).toFixed(1)} GB` : `${m.size_mb} MB`}</Badge>
        <Badge><Globe className="size-2.5" /> {m.languages}</Badge>
        <Badge tone="sky">{m.backend}</Badge>
        <Badge><Scale className="size-2.5" /> {m.license}</Badge>
        {m.info?.tier === 'cpu' && <Badge tone="teal"><Gauge className="size-2.5" /> CPU-fast</Badge>}
        {m.info?.tier === 'accuracy' && <Badge tone="amber"><Target className="size-2.5" /> High accuracy</Badge>}
        {m.info?.hotwords && <Badge tone="lilac">Hotwords</Badge>}
      </div>
      <div className="mt-4 flex items-center gap-2">
        {!m.available ? (
          <span className="text-[11px] text-neutral-600">Not in this engine build yet. Update the VoxFlow engine to download it.</span>
        ) : m.downloading ? (
          <div className="flex flex-1 items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
              <div className="h-full rounded-full bg-mint-400 transition-[width] duration-300" style={{ width: `${pct}%` }} />
            </div>
            <span className="w-10 text-right font-mono text-[11px] tabular-nums text-neutral-400">{pct}%</span>
          </div>
        ) : m.installed ? (
          <>
            <Button size="sm" variant={active ? 'secondary' : 'accent'} loading={busy === 'load'} onClick={load} icon={<Play className="size-3" />}>
              {active ? 'Reload' : 'Load & activate'}
            </Button>
            <Button size="sm" variant="ghost" className="hover:text-red-300" loading={busy === 'delete'} onClick={remove} icon={<Trash2 className="size-3" />}>
              Delete
            </Button>
          </>
        ) : (
          <Button size="sm" variant="primary" loading={busy === 'download'} onClick={download} icon={<Download className="size-3" />}>
            Download
          </Button>
        )}
      </div>
    </div>
  );
}

export function ModelsPage({ data, status }: { data: AppData; status: EngineStatus | null }) {
  const connected = status?.connection === 'connected';
  const { models: engineModels, error, loading, refresh, setError } = useModels(connected);
  const models = mergeCatalog(engineModels);
  const s = data.settings;
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<PolishResponse | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);

  const activeId = s.remoteServer?.enabled || ['cloud','deepgram'].includes(s.asr.backend) ? 'cloud' : s.asr.backend;
  const isActive = (m: DisplayModel) =>
    m.installed &&
    (activeId === m.id || (!!status?.health?.model_loaded && status.health.active_model === m.id && activeId !== 'cloud'));

  const activate = async (id: string) => {
    setError(null);
    const r = await vf().engine.request<{ load_time_ms: number }>('POST', `/models/${encodeURIComponent(id)}/load`);
    if (!r.ok) {
      setError(r.error ?? 'Load failed');
      return;
    }
    if ((LOCAL_BACKENDS as string[]).includes(id)) await vf().data.updateSettings({ remoteServer: { ...s.remoteServer!, enabled: false }, asr: { backend: id as AsrBackendId } });
    void refresh();
  };

  const setPolishing = (patch: Partial<AppData['settings']['polishing']>) => vf().data.updateSettings({ polishing: patch });


  const testPolish = async () => {
    setTesting(true);
    setTestError(null);
    const r = await vf().engine.request<PolishResponse>('POST', '/polish', {
      raw_text: 'um so can you uh send the report by friday actually thursday',
      app_context: { app_name: 'VoxFlow', window_title: 'Test', category: 'work_messaging', style: 'casual', selected_text: '', text_before_cursor: '', text_after_cursor: '' },
      dictionary: [],
      snippets: [],
      polishing: s.polishing,
      mode: 'dictation',
      instruction: '',
    });
    setTesting(false);
    if (r.ok && r.data) setTestResult(r.data);
    else setTestError(r.error ?? 'Test failed');
  };

  const providers: { id: PolishProvider; title: string; desc: string; icon: typeof Cpu }[] = [
    { id: 'deterministic', title: 'Built-in (offline)', desc: 'Zero-latency rule engine: fillers, backtracking, lists, punctuation, tone.', icon: Zap },
    { id: 'ollama', title: 'Local LLM (Ollama)', desc: 'Constrained rewrite via a local model, verification-gated with fallback.', icon: Server },
    { id: 'openai_compatible', title: 'Cloud (BYOK)', desc: 'Any OpenAI-compatible endpoint — Groq, OpenRouter, Cerebras, OpenAI.', icon: Cloud },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Models & AI Engine"
        description="Choose where to transcribe speech and how to polish the text."
        actions={
          <Button
            variant="ghost"
            icon={<RotateCw className={cn('size-3.5', restarting && 'animate-spin')} />}
            onClick={async () => {
              setRestarting(true);
              await vf().engine.restart();
              setRestarting(false);
            }}
          >
            Restart engine
          </Button>
        }
      />

      <CloudSetup settings={s} />
      <Card>
        <div className="grid grid-cols-4 divide-x divide-white/[0.05]">
          {[
            { label: 'Status', value: status?.connection ?? '—', tone: cn('capitalize', connected ? 'text-mint-300' : 'text-amber-300') },
            { label: 'Mode', value: status ? (status.managed ? 'Managed sidecar' : 'External process') : '—' },
            { label: 'Live events', value: status?.wsConnected ? 'Streaming' : 'Disconnected' },
            { label: 'Version', value: status?.health ? `v${status.health.version} · ${status.health.platform}` : '—' },
          ].map((x) => (
            <div key={x.label} className="px-5 py-3.5">
              <div className="text-[11px] text-neutral-500">{x.label}</div>
              <div className={cn('mt-1 text-[13px] font-medium text-neutral-200', x.tone)}>{x.value}</div>
            </div>
          ))}
        </div>
        {!connected && status?.message && <div className="border-t border-white/[0.05] px-5 py-2.5 text-xs text-neutral-500">{status.message}</div>}
      </Card>

      <Card>
        <CardHeader
          title="Speech recognition models"
          description="Parakeet Ultra is the recommended default. CPU-fast models run well on any laptop; high-accuracy models want a GPU or a fast multi-core CPU. Qwen3-ASR also biases toward your Personal Dictionary (hotwords)."
          icon={<Cpu className="size-4" />}
          actions={<Button size="sm" variant="ghost" icon={<RefreshCw className={cn('size-3', loading && 'animate-spin')} />} onClick={refresh} disabled={!connected}>Refresh</Button>}
        />
        {error && <div className="mx-5 mb-3 rounded-lg border border-red-500/20 bg-red-500/[0.06] px-3 py-2 text-xs text-red-200">{error}</div>}
        <div className="grid grid-cols-2 gap-3 px-5 pb-5">
          {!connected ? (
            <div className="col-span-2 flex items-center gap-2 py-8 text-xs text-neutral-500 justify-center">
              {status?.connection === 'starting' ? <Spinner /> : null}
              {status?.connection === 'starting' ? 'Waiting for the engine…' : 'Engine offline — models will appear once it is running.'}
            </div>
          ) : engineModels.length === 0 && loading ? (
            <div className="col-span-2 grid place-items-center py-8"><Spinner /></div>
          ) : (
            models.map((m) => <ModelCard key={m.id} m={m} active={isActive(m)} onActivate={activate} onRefresh={refresh} setError={setError} />)
          )}
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Grammar polishing engine"
          description="Cleanup is never a gate: if an LLM is slow, chatty or changes meaning, VoxFlow falls back to the built-in engine automatically."
          icon={<Sparkles className="size-4" />}
          actions={
            <div className="flex items-center gap-2 text-xs text-neutral-400">
              Polishing <Toggle checked={s.polishing.enabled} onChange={(v) => setPolishing({ enabled: v })} />
            </div>
          }
        />
        <div className={cn('grid grid-cols-3 gap-3 px-5', !s.polishing.enabled && 'pointer-events-none opacity-40')}>
          {providers.map((p) => {
            const Icon = p.icon;
            const sel = s.polishing.provider === p.id;
            return (
              <button
                key={p.id}
                onClick={() => setPolishing({ provider: p.id })}
                className={cn(
                  'rounded-xl border p-3.5 text-left transition-all',
                  sel ? 'border-mint-400/40 bg-forest/70' : 'border-white/[0.06] bg-white/[0.015] hover:border-white/15',
                )}
              >
                <div className="flex items-center gap-2">
                  <Icon className={cn('size-4', sel ? 'text-mint-300' : 'text-neutral-500')} />
                  <span className="text-[13px] font-medium text-neutral-100">{p.title}</span>
                </div>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-neutral-500">{p.desc}</p>
              </button>
            );
          })}
        </div>

        {s.polishing.enabled && s.polishing.provider !== 'deterministic' && (
          <div className="mx-5 mt-4 space-y-3 rounded-xl border border-white/[0.05] bg-[#171717] p-4 animate-fade-up">
            {s.polishing.provider === 'openai_compatible' && (
              <div className="flex flex-wrap gap-1.5">
                {CLOUD_PRESETS.map((p) => (
                  <Button key={p.label} size="sm" variant={s.polishing.base_url === p.base ? 'secondary' : 'ghost'} onClick={() => setPolishing({ base_url: p.base, model: p.llm, api_key: p.base === s.polishing.base_url ? s.polishing.api_key : "" })}>
                    {p.label}
                  </Button>
                ))}
              </div>
            )}
            <div className="grid grid-cols-3 gap-3">
              <Field label="Base URL">
                <Input
                  key={`${s.polishing.provider}-${s.polishing.base_url}`}
                  defaultValue={s.polishing.base_url}
                  placeholder={s.polishing.provider === 'ollama' ? 'http://127.0.0.1:11434' : 'https://api.groq.com/openai/v1'}
                  onBlur={(e) => setPolishing({ base_url: e.target.value.trim(), api_key: e.target.value.trim() === s.polishing.base_url ? s.polishing.api_key : "" })}
                />
              </Field>
              <Field label="Model">
                <Input
                  key={`m-${s.polishing.model}`}
                  defaultValue={s.polishing.model}
                  placeholder={s.polishing.provider === 'ollama' ? 'qwen3:1.7b' : 'llama-3.1-8b-instant'}
                  onBlur={(e) => setPolishing({ model: e.target.value.trim() })}
                />
              </Field>
              {s.polishing.provider === 'openai_compatible' ? (
                <Field label="API key" hint="Stored locally in your VoxFlow data file.">
                  <Input key={s.polishing.base_url + s.polishing.api_key} type="password" defaultValue={s.polishing.api_key} placeholder="sk-…" onBlur={(e) => setPolishing({ api_key: e.target.value.trim() })} />
                </Field>
              ) : (
                <Field label="Timeout (ms)" hint="Falls back to built-in after this.">
                  <Input type="number" min={300} step={100} defaultValue={s.polishing.timeout_ms} onBlur={(e) => setPolishing({ timeout_ms: Number(e.target.value) || 1500 })} />
                </Field>
              )}
            </div>
            {s.polishing.provider === 'ollama' && (
              <p className="text-[11px] text-neutral-600">
                Install Ollama, then run <code className="font-mono text-neutral-400">ollama pull qwen3:1.7b</code>. Qwen3 1.7B/4B, Gemma 3 and Llama 3.2 3B work well.
              </p>
            )}
          </div>
        )}

        <div className="flex items-center gap-3 px-5 py-4">
          <Button size="sm" onClick={testPolish} loading={testing} disabled={!connected} icon={<Zap className="size-3" />}>
            Test polishing
          </Button>
          {testing && <Loader2 className="size-3.5 animate-spin text-neutral-500" />}
          {testError && <span className="text-xs text-red-300">{testError}</span>}
          {testResult && !testing && (
            <div className="flex min-w-0 flex-1 items-center gap-2 text-xs animate-fade-up">
              <span className="truncate text-neutral-200">“{testResult.polished_text}”</span>
              <Badge tone="teal">{testResult.polish_latency_ms} ms</Badge>
              <Badge>{testResult.polishing_provider_used}</Badge>
              {testResult.fallback_reason && <Badge tone="amber">fallback: {testResult.fallback_reason}</Badge>}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
