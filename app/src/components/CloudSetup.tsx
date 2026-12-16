import { Cloud } from 'lucide-react';
import { useState } from 'react';
import type { Settings } from '../../shared/types';
import { vf } from '../lib/bridge';
import { Badge, Button, Card, CardHeader, Field, Input } from './ui';

const options = [
  { id:'groq', title:'Use Groq Free', hint:'Recommended · Free tier, one key for speech and grammar', url:'https://api.groq.com/openai/v1', model:'whisper-large-v3-turbo' },
  { id:'deepgram', title:'Use Deepgram Nova-3', hint:'Dictionary keyterms · $200 free credit', url:'https://api.deepgram.com/v1/listen', model:'nova-3' },
  { id:'openai', title:'Use OpenAI', hint:'gpt-transcribe', url:'https://api.openai.com/v1', model:'gpt-transcribe' },
  { id:'openai_compatible', title:'Custom server', hint:'OpenAI-compatible API', url:'', model:'' },
  { id:'remote_voxflow', title:'Remote VoxFlow', hint:'Use the server’s active model', url:'', model:'' },
];

export function CloudSetup({ settings: s }: { settings: Settings }) {
  const remote = s.remoteServer!;
  const a = s.asr;
  const current = remote.enabled ? options[4] : a.backend === 'deepgram' ? options[1] :
    a.backend === 'cloud' ? options.find(p => p.url === a.cloud_base_url) ?? options[3] : undefined;
  const [feedback, setFeedback] = useState<{ok:boolean; text:string}>();
  const [testing, setTesting] = useState(false);
  const url = remote.enabled ? remote.url : a.cloud_base_url;
  const key = remote.enabled ? remote.apiToken : a.cloud_api_key;
  const update = vf().data.updateSettings;
  const [draft, setDraft] = useState({ url, key, model:a.cloud_model });
  const custom = current?.id === 'openai_compatible';
  function choose(p: typeof options[number]) {
    setFeedback(undefined);
    if (p === current) return;
    setDraft(p.id === 'remote_voxflow' ? {url:remote.url,key:remote.apiToken,model:''} :
      {url:p.url,key:p.url && p.url === a.cloud_base_url ? a.cloud_api_key : '',model:p.model});
    if (p.id === 'remote_voxflow') return update({ remoteServer:{ ...remote, enabled:true } });
    return update({ remoteServer:{ ...remote, enabled:false }, asr:{
      backend:p.id === 'deepgram' ? 'deepgram' : 'cloud', cloud_base_url:p.url,
      cloud_model:p.model, cloud_api_key:p.url && p.url === a.cloud_base_url ? a.cloud_api_key : '',
    } });
  }
  async function test() {
    setTesting(true);
    setFeedback(undefined);
    try {
      const r = await vf().engine.request<{ok:boolean; latency_ms:number; error?:string}>('POST','/cloud/test',
        { kind:'asr', provider:current?.id, base_url:draft.url, api_key:draft.key, model:draft.model });
      setFeedback(r.ok && r.data?.ok ? {ok:true,text:'Connected in ' + r.data.latency_ms + ' ms'} :
        {ok:false,text:r.data?.error ?? r.error ?? 'Connection failed.'});
    } finally { setTesting(false); }
  }
  return <Card className="bg-[#1d1d1d]">
    <CardHeader title="Cloud & remote servers" icon={<Cloud className="size-4" />}
      description="Record on this computer. Send the WAV clip to your provider without downloading a speech model."
      actions={<Badge tone="mint">{current ? 'Cloud' : 'Local'}</Badge>} />
    <div className="space-y-3 px-5 pb-5 text-xs">
      <div className="grid grid-cols-3 gap-2">
        {options.map(p => <button key={p.id} disabled={testing} onClick={() => choose(p)} aria-pressed={current === p}
          className={'rounded-xl border p-3 text-left transition-colors ' + (current === p ? 'border-mint-400/40 bg-[#0c3b36] text-[#8ed6cb]' : 'border-white/10 bg-[#191919] text-neutral-200 hover:border-white/25')}>
          <strong className="font-medium">{p.title}</strong><span className="mt-1 block text-[11px] text-neutral-400">{p.hint}</span>
        </button>)}
        <button disabled={testing} className="rounded-xl border border-white/10 p-3 text-left text-neutral-300 hover:border-white/25"
          onClick={() => { setFeedback(undefined); void update({remoteServer:{ ...remote,enabled:false }, asr:{backend:['cloud','deepgram'].includes(a.backend) ? 'parakeet-ultra' : a.backend}}); }}>
          Use local models<span className="mt-1 block text-[11px] text-neutral-400">Choose a model below</span>
        </button>
      </div>
      {current && <fieldset disabled={testing} onChange={() => setFeedback(undefined)} className="space-y-3">
        <div className="flex gap-3 [&>*]:flex-1">
          {(custom || remote.enabled) && <Field label="Server URL"><Input value={draft.url} placeholder="https://…" onChange={e => {
            setDraft({...draft,url:e.target.value.trim(),key:''});
            void update(remote.enabled ? {remoteServer:{ ...remote,url:e.target.value.trim(),apiToken:'' }} :
              {asr:{ cloud_base_url:e.target.value.trim(), cloud_api_key:'' }});
          }} /></Field>}
          {!remote.enabled && <Field label="Speech model"><Input value={draft.model} onChange={e => {setDraft({...draft,model:e.target.value}); void update({asr:{cloud_model:e.target.value}});}} /></Field>}
          <Field label={remote.enabled ? 'Bearer token (optional)' : 'API key'}><Input type="password" value={draft.key}
            onChange={e => { const value=e.target.value.trim(); setDraft({...draft,key:value}); void update(remote.enabled ?
              {remoteServer:{ ...remote,apiToken:value }} : {asr:{cloud_api_key:value}}); }} /></Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" loading={testing} disabled={!draft.url} onClick={test}>Test Connection</Button>
          {current.id === 'groq' && <Button size="sm" variant="secondary" disabled={!draft.key}
            onClick={() => update({polishing:{ enabled:true,provider:'openai_compatible',api_key:draft.key,base_url:draft.url,model:'llama-3.1-8b-instant' }})}>
            {s.polishing.enabled && s.polishing.provider === 'openai_compatible' && s.polishing.base_url === draft.url && draft.key && s.polishing.api_key === draft.key && s.polishing.model === 'llama-3.1-8b-instant' ? 'Grammar polishing enabled' : 'Use same key for AI grammar polishing'} · llama-3.1-8b-instant
          </Button>}
          {feedback && <span role="status" className={feedback.ok ? 'text-mint-300' : 'text-red-300'}>{feedback.text}</span>}
        </div>
        <p className="text-neutral-400">{remote.enabled ? 'Use HTTPS outside localhost. The server receives your clip and language.' : 'The provider can receive dictionary terms with your clip.'} {s.polishing.enabled && s.polishing.provider === 'openai_compatible' && 'Cloud polishing also sends text to ' + s.polishing.base_url + '.'}</p>
      </fieldset>}
    </div>
  </Card>;
}
