import { Check, Cloud, Cpu, Download, HardDrive, Loader2, Play, RefreshCw, RotateCw, Server, Sparkles, Trash2, Zap } from 'lucide-react';
import { useState } from 'react';
import type { AppData, AsrBackend, EngineModel, EngineStatus, PolishProvider, PolishResponse } from '../../shared/types';
import { Badge, Button, Card, CardHeader, Field, Input, PageHeader, SettingRow, Spinner, Toggle } from '../components/ui';
import { useModels, vf } from '../lib/bridge';
import { cn } from '../lib/utils';

const LOCAL_BACKENDS: AsrBackend[] = ['parakeet-v3', 'parakeet-v2', 'whisper-turbo', 'whisper-small'];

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
  m: EngineModel;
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
        active ? 'border-emerald-500/30 bg-emerald-500/[0.04] shadow-[0_0_32px_-12px_rgba(16,185,129,0.5)]' : 'border-white/[0.06] bg-white/[0.015]',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h4 className="text-[13.5px] font-semibold text-zinc-100">{m.name}</h4>
            {m.recommended && (
              <Badge tone="emerald">
                <Sparkles className="size-2.5" /> Recommended
              </Badge>
            )}
            {active && <Badge tone="emerald"><Check className="size-2.5" /> Active</Badge>}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-zinc-500">{m.description}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Badge><HardDrive className="size-2.5" /> {m.size_mb >= 1000 ? `${(m.size_mb / 1000).toFixed(1)} GB` : `${m.size_mb} MB`}</Badge>
        <Badge>{m.languages}</Badge>
        <Badge>{m.backend}</Badge>
        <Badge>{m.license}</Badge>
      </div>
      <div className="mt-4 flex items-center gap-2">
        {m.downloading ? (
          <div className="flex flex-1 items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
              <div className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-violet-400 transition-[width] duration-300" style={{ width: `${pct}%` }} />
            </div>
            <span className="w-10 text-right font-mono text-[11px] tabular-nums text-zinc-400">{pct}%</span>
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
  const { models, error, loading, refresh, setError } = useModels(connected);
  const s = data.settings;
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<PolishResponse | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);

  const activeId = s.asr.backend === 'cloud' ? 'cloud' : s.asr.backend;
  const isActive = (m: EngineModel) =>
    m.installed &&
    (activeId === m.id || (!!status?.health?.active_model && status.health.active_model === m.id && activeId !== 'cloud'));

  const activate = async (id: string) => {
    setError(null);
    const r = await vf().engine.request<{ load_time_ms: number }>('POST', `/models/${encodeURIComponent(id)}/load`);
    if (!r.ok) {
      setError(r.error ?? 'Load failed');
      return;
    }
    if ((LOCAL_BACKENDS as string[]).includes(id)) await vf().data.updateSettings({ asr: { backend: id as AsrBackend } });
    void refresh();
  };

  const setPolishing = (patch: Partial<AppData['settings']['polishing']>) => vf().data.updateSettings({ polishing: patch });
  const setAsr = (patch: Partial<AppData['settings']['asr']>) => vf().data.updateSettings({ asr: patch });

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
        description="Everything runs on your machine by default. Download a speech model, pick how text is polished, and optionally bring your own cloud key."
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

      <Card>
        <div className="grid grid-cols-4 divide-x divide-white/[0.05]">
          {[
            { label: 'Status', value: status?.connection ?? '—', tone: cn('capitalize', connected ? 'text-emerald-300' : 'text-amber-300') },
            { label: 'Mode', value: status ? (status.managed ? 'Managed sidecar' : 'External process') : '—' },
            { label: 'Live events', value: status?.wsConnected ? 'Streaming' : 'Disconnected' },
            { label: 'Version', value: status?.health ? `v${status.health.version} · ${status.health.platform}` : '—' },
          ].map((x) => (
            <div key={x.label} className="px-5 py-3.5">
              <div className="text-[11px] text-zinc-500">{x.label}</div>
              <div className={cn('mt-1 text-[13px] font-medium text-zinc-200', x.tone)}>{x.value}</div>
            </div>
          ))}
        </div>
        {!connected && status?.message && <div className="border-t border-white/[0.05] px-5 py-2.5 text-xs text-zinc-500">{status.message}</div>}
      </Card>

      <Card>
        <CardHeader
          title="Speech recognition models"
          description="Parakeet TDT v3 is the fastest accurate CPU model (~0.4 s for 3 s of audio). Whisper covers 99+ languages."
          icon={<Cpu className="size-4" />}
          actions={<Button size="sm" variant="ghost" icon={<RefreshCw className={cn('size-3', loading && 'animate-spin')} />} onClick={refresh} disabled={!connected}>Refresh</Button>}
        />
        {error && <div className="mx-5 mb-3 rounded-lg border border-red-500/20 bg-red-500/[0.06] px-3 py-2 text-xs text-red-200">{error}</div>}
        <div className="grid grid-cols-2 gap-3 px-5 pb-5">
          {!connected ? (
            <div className="col-span-2 flex items-center gap-2 py-8 text-xs text-zinc-500 justify-center">
              {status?.connection === 'starting' ? <Spinner /> : null}
              {status?.connection === 'starting' ? 'Waiting for the engine…' : 'Engine offline — models will appear once it is running.'}
            </div>
          ) : models.length === 0 && loading ? (
            <div className="col-span-2 grid place-items-center py-8"><Spinner /></div>
          ) : (
            models.map((m) => <ModelCard key={m.id} m={m} active={isActive(m)} onActivate={activate} onRefresh={refresh} setError={setError} />)
          )}
        </div>
        <div className="border-t border-white/[0.05]">
          <SettingRow title="Cloud transcription (BYOK)" description="Send audio to an OpenAI-compatible /audio/transcriptions endpoint instead of a local model.">
            <Toggle checked={s.asr.backend === 'cloud'} onChange={(v) => setAsr({ backend: v ? 'cloud' : (LOCAL_BACKENDS.find((b) => models.find((m) => m.id === b)?.installed) ?? 'parakeet-v3') })} />
          </SettingRow>
          {s.asr.backend === 'cloud' && (
            <div className="grid grid-cols-3 gap-3 px-5 pb-4 animate-fade-up">
              <Field label="Base URL">
                <Input defaultValue={s.asr.cloud_base_url} onBlur={(e) => setAsr({ cloud_base_url: e.target.value.trim() })} />
              </Field>
              <Field label="API key">
                <Input type="password" defaultValue={s.asr.cloud_api_key} placeholder="sk-…" onBlur={(e) => setAsr({ cloud_api_key: e.target.value.trim() })} />
              </Field>
              <Field label="Model">
                <Input defaultValue={s.asr.cloud_model} onBlur={(e) => setAsr({ cloud_model: e.target.value.trim() })} />
              </Field>
            </div>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Grammar polishing engine"
          description="Cleanup is never a gate: if an LLM is slow, chatty or changes meaning, VoxFlow falls back to the built-in engine automatically."
          icon={<Sparkles className="size-4" />}
          actions={
            <div className="flex items-center gap-2 text-xs text-zinc-400">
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
                  sel ? 'border-violet-400/40 bg-violet-500/[0.08] shadow-[0_0_24px_-10px_rgba(139,92,246,0.7)]' : 'border-white/[0.06] bg-white/[0.015] hover:border-white/15',
                )}
              >
                <div className="flex items-center gap-2">
                  <Icon className={cn('size-4', sel ? 'text-violet-300' : 'text-zinc-500')} />
                  <span className="text-[13px] font-medium text-zinc-100">{p.title}</span>
                </div>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-zinc-500">{p.desc}</p>
              </button>
            );
          })}
        </div>

        {s.polishing.enabled && s.polishing.provider !== 'deterministic' && (
          <div className="mx-5 mt-4 space-y-3 rounded-xl border border-white/[0.05] bg-black/20 p-4 animate-fade-up">
            {s.polishing.provider === 'openai_compatible' && (
              <div className="flex flex-wrap gap-1.5">
                {CLOUD_PRESETS.map((p) => (
                  <Button key={p.label} size="sm" variant={s.polishing.base_url === p.base ? 'secondary' : 'ghost'} onClick={() => setPolishing({ base_url: p.base, model: p.llm })}>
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
                  onBlur={(e) => setPolishing({ base_url: e.target.value.trim() })}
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
                  <Input type="password" defaultValue={s.polishing.api_key} placeholder="sk-…" onBlur={(e) => setPolishing({ api_key: e.target.value.trim() })} />
                </Field>
              ) : (
                <Field label="Timeout (ms)" hint="Falls back to built-in after this.">
                  <Input type="number" min={300} step={100} defaultValue={s.polishing.timeout_ms} onBlur={(e) => setPolishing({ timeout_ms: Number(e.target.value) || 1500 })} />
                </Field>
              )}
            </div>
            {s.polishing.provider === 'ollama' && (
              <p className="text-[11px] text-zinc-600">
                Install Ollama, then run <code className="font-mono text-zinc-400">ollama pull qwen3:1.7b</code>. Qwen3 1.7B/4B, Gemma 3 and Llama 3.2 3B work well.
              </p>
            )}
          </div>
        )}

        <div className="flex items-center gap-3 px-5 py-4">
          <Button size="sm" onClick={testPolish} loading={testing} disabled={!connected} icon={<Zap className="size-3" />}>
            Test polishing
          </Button>
          {testing && <Loader2 className="size-3.5 animate-spin text-zinc-500" />}
          {testError && <span className="text-xs text-red-300">{testError}</span>}
          {testResult && !testing && (
            <div className="flex min-w-0 flex-1 items-center gap-2 text-xs animate-fade-up">
              <span className="truncate text-zinc-200">“{testResult.polished_text}”</span>
              <Badge tone="violet">{testResult.polish_latency_ms} ms</Badge>
              <Badge>{testResult.polishing_provider_used}</Badge>
              {testResult.fallback_reason && <Badge tone="amber">fallback: {testResult.fallback_reason}</Badge>}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
