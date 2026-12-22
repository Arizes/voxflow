/**
 * Cloud + self-hosted transcription.
 *
 * Audio capture uses `expo-audio` (the SDK 55+ successor of expo-av's
 * Audio.Recording). Recordings are sent to:
 *  - Groq / OpenAI / any OpenAI-compatible `/audio/transcriptions` endpoint
 *  - Deepgram Nova-3 `/v1/listen` (dictionary words as `keyterm` params)
 *  - A self-hosted VoxFlow engine: `POST <serverUrl>/transcribe/audio`
 */
import { Platform } from 'react-native';
import { AudioQuality, IOSOutputFormat, type RecordingOptions } from 'expo-audio';
import { countWords, polish, type LlmConfig } from './polishing';
import type { AsrProvider, DictEntry, PolishProvider, Settings, Snippet, Style } from './types';

/** 16 kHz mono. iOS records 16-bit PCM WAV (what the VoxFlow server decodes); Android records AAC; web records WebM/Opus. */
export const RECORDING_OPTIONS: RecordingOptions = {
  extension: '.wav',
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 256000,
  isMeteringEnabled: true,
  ios: {
    extension: '.wav',
    outputFormat: IOSOutputFormat.LINEARPCM,
    audioQuality: AudioQuality.HIGH,
    sampleRate: 16000,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  android: {
    extension: '.m4a',
    outputFormat: 'mpeg4',
    audioEncoder: 'aac',
    sampleRate: 16000,
  },
  web: { mimeType: 'audio/webm', bitsPerSecond: 128000 },
};

export interface RecordedAudio {
  uri: string;
  durationMs: number;
}

export const PROVIDER_URLS = {
  groq: 'https://api.groq.com/openai/v1',
  openai: 'https://api.openai.com/v1',
  deepgram: 'https://api.deepgram.com/v1',
} as const;

export const ASR_MODELS: Record<AsrProvider, string[]> = {
  groq: ['whisper-large-v3-turbo', 'whisper-large-v3'],
  deepgram: ['nova-3', 'nova-3-medical', 'nova-2'],
  openai: ['gpt-transcribe', 'gpt-4o-transcribe', 'gpt-4o-mini-transcribe', 'whisper-1'],
  custom: ['whisper-large-v3-turbo'],
  server: ['server default'],
};

export const POLISH_MODELS: Record<PolishProvider, string[]> = {
  groq: ['llama-3.1-8b-instant', 'llama-3.3-70b-versatile'],
  openai: ['gpt-4.1-mini', 'gpt-4.1-nano'],
  custom: ['llama-3.1-8b-instant'],
  deterministic: ['built-in rules'],
};

function audioMeta(uri: string) {
  if (Platform.OS === 'web') return { name: 'dictation.webm', type: 'audio/webm' };
  if (Platform.OS === 'ios' || uri.endsWith('.wav')) return { name: 'dictation.wav', type: 'audio/wav' };
  return { name: 'dictation.m4a', type: 'audio/mp4' };
}

async function webBlob(uri: string): Promise<Blob> {
  return (await fetch(uri)).blob();
}

/** Appends the recording to a multipart form in the way each platform's fetch understands. */
async function appendAudio(form: FormData, field: string, uri: string, wav = false) {
  const meta = audioMeta(uri);
  if (Platform.OS === 'web') {
    const blob = wav ? await toWav(await webBlob(uri)) : await webBlob(uri);
    form.append(field, blob, wav ? 'dictation.wav' : meta.name);
  } else {
    // React Native's FormData accepts a { uri, name, type } file descriptor.
    form.append(field, { uri, name: meta.name, type: meta.type } as unknown as Blob);
  }
}

async function rawBytes(uri: string): Promise<ArrayBuffer | Blob> {
  if (Platform.OS === 'web') return webBlob(uri);
  const { File } = await import('expo-file-system');
  return new File(uri).arrayBuffer();
}

/** Web only: decode the MediaRecorder output and re-encode as 16 kHz mono 16-bit WAV for the VoxFlow server. */
async function toWav(blob: Blob): Promise<Blob> {
  const AC: typeof AudioContext = (globalThis as any).AudioContext ?? (globalThis as any).webkitAudioContext;
  const ctx = new AC();
  const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  void ctx.close();
  const rate = 16000;
  const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * rate), rate);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  const pcm = (await offline.startRendering()).getChannelData(0);
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + pcm.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, pcm.length * 2, true);
  pcm.forEach((s, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Blob([buf], { type: 'audio/wav' });
}

const UPLOAD_TIMEOUT_MS = 90_000;
const PING_TIMEOUT_MS = 15_000;

/** fetch has no timeout of its own: on a dropped connection the app would stay on "Transcribing" forever. */
async function request(url: string, init: RequestInit, label: string, timeoutMs = UPLOAD_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    if (res.ok) return await res.json();
    const detail = (await res.text().catch(() => '')).slice(0, 240);
    throw new Error(`${label} HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
  } catch (e) {
    if (ctrl.signal.aborted) throw new Error(`${label} timed out. Check your connection and try again.`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const activeWords = (dictionary: DictEntry[]) => dictionary.filter((d) => !d.deleted && d.word.trim()).map((d) => d.word.trim());

function openAiBase(s: Settings): { base: string; key: string } {
  if (s.asrProvider === 'groq') return { base: PROVIDER_URLS.groq, key: s.keys.groq };
  if (s.asrProvider === 'openai') return { base: PROVIDER_URLS.openai, key: s.keys.openai };
  return { base: s.customBaseUrl.replace(/\/+$/, ''), key: s.keys.custom };
}

async function transcribeOpenAiCompatible(audio: RecordedAudio, s: Settings, dictionary: DictEntry[]) {
  const { base, key } = openAiBase(s);
  if (!base) throw new Error('Set a base URL for the custom provider in Settings.');
  if (!key && s.asrProvider !== 'custom') throw new Error(`Add your ${s.asrProvider === 'groq' ? 'Groq' : 'OpenAI'} API key in Settings.`);
  const form = new FormData();
  await appendAudio(form, 'file', audio.uri);
  form.append('model', s.asrModel);
  form.append('response_format', 'json');
  const words = activeWords(dictionary);
  // Whisper-family prompts bias spelling toward these terms (~224 token limit).
  if (words.length) form.append('prompt', words.join(', ').slice(0, 800));
  const json = await request(
    `${base}/audio/transcriptions`,
    { method: 'POST', headers: key ? { Authorization: `Bearer ${key}` } : {}, body: form },
    'Transcription',
  );
  return { text: String(json.text ?? '').trim(), language: String(json.language ?? 'auto') };
}

async function transcribeDeepgram(audio: RecordedAudio, s: Settings, dictionary: DictEntry[]) {
  if (!s.keys.deepgram) throw new Error('Add your Deepgram API key in Settings.');
  const model = s.asrModel || 'nova-3';
  const params = new URLSearchParams({ model, smart_format: 'true', punctuate: 'true' });
  // Without this Deepgram assumes English. The medical model is English-only.
  if (!model.includes('medical')) params.set('detect_language', 'true');
  // Only Nova-3 accepts keyterm; older models reject the whole request.
  if (model.startsWith('nova-3'))
    activeWords(dictionary)
      .slice(0, 50)
      .forEach((w) => params.append('keyterm', w));
  const json = await request(
    `${PROVIDER_URLS.deepgram}/listen?${params}`,
    {
      method: 'POST',
      headers: { Authorization: `Token ${s.keys.deepgram}`, 'Content-Type': audioMeta(audio.uri).type },
      body: (await rawBytes(audio.uri)) as BodyInit,
    },
    'Deepgram',
  );
  const alt = json?.results?.channels?.[0]?.alternatives?.[0];
  return { text: String(alt?.transcript ?? '').trim(), language: String(json?.results?.channels?.[0]?.detected_language ?? 'en') };
}

export interface DictationResult {
  rawText: string;
  polishedText: string;
  language: string;
  wordsCount: number;
  wpm: number;
  fixesCount: number;
  durationMs: number;
  provider: string;
  fallbackReason: string | null;
}

/** LLM config for the selected polish provider, or null for deterministic-only polishing. */
export function llmConfig(s: Settings): LlmConfig | null {
  switch (s.polishProvider) {
    case 'groq':
      return s.keys.groq ? { baseUrl: PROVIDER_URLS.groq, apiKey: s.keys.groq, model: s.polishModel } : null;
    case 'openai':
      return s.keys.openai ? { baseUrl: PROVIDER_URLS.openai, apiKey: s.keys.openai, model: s.polishModel } : null;
    case 'custom':
      return s.customBaseUrl ? { baseUrl: s.customBaseUrl, apiKey: s.keys.custom, model: s.polishModel } : null;
    default:
      return null;
  }
}

function serverHeaders(s: Settings): Record<string, string> {
  return s.serverToken ? { Authorization: `Bearer ${s.serverToken}` } : {};
}

async function transcribeServer(audio: RecordedAudio, s: Settings, style: Style, dictionary: DictEntry[], snippets: Snippet[]): Promise<DictationResult> {
  const base = s.serverUrl.replace(/\/+$/, '');
  if (!base) throw new Error('Set your VoxFlow server URL in Settings.');
  const llm = llmConfig(s);
  const metadata = {
    app_context: { app_name: 'VoxFlow Mobile', category: style === 'code' ? 'code' : 'other', style },
    dictionary: dictionary.filter((d) => !d.deleted).map((d) => ({ word: d.word, misheard_as: d.misheard_as })),
    snippets: snippets.filter((x) => !x.deleted).map((x) => ({ trigger: x.trigger, expansion: x.expansion })),
    // Only sent to YOUR server, and only when an LLM polisher is configured.
    ...(llm ? { polishing: { enabled: true, provider: 'openai_compatible', base_url: llm.baseUrl, api_key: llm.apiKey, model: llm.model, timeout_ms: 8000 } } : {}),
  };
  if (Platform.OS === 'android')
    throw new Error('The VoxFlow server expects WAV audio, which Android cannot record natively. Use Groq/Deepgram/OpenAI on Android, or iOS / mobile web for the self-hosted server.');
  const form = new FormData();
  await appendAudio(form, 'file', audio.uri, true);
  form.append('metadata', JSON.stringify(metadata));
  const json = await request(`${base}/transcribe/audio`, { method: 'POST', headers: serverHeaders(s), body: form }, 'VoxFlow server');
  return {
    rawText: json.raw_text ?? '',
    polishedText: json.polished_text ?? json.raw_text ?? '',
    language: json.language ?? 'auto',
    wordsCount: json.words_count ?? countWords(json.polished_text ?? ''),
    wpm: json.wpm ?? 0,
    fixesCount: json.fixes_count ?? 0,
    durationMs: json.duration_ms ?? audio.durationMs,
    provider: `server:${json.polishing_provider_used ?? 'deterministic'}`,
    fallbackReason: json.fallback_reason ?? null,
  };
}

/** Full pipeline: transcribe → polish (deterministic + optional verified LLM pass). */
export async function dictate(audio: RecordedAudio, s: Settings, style: Style, dictionary: DictEntry[], snippets: Snippet[]): Promise<DictationResult> {
  if (s.asrProvider === 'server') return transcribeServer(audio, s, style, dictionary, snippets);
  const asr = s.asrProvider === 'deepgram' ? await transcribeDeepgram(audio, s, dictionary) : await transcribeOpenAiCompatible(audio, s, dictionary);
  if (!asr.text) throw new Error('No speech recognized.');
  const p = await polish({ rawText: asr.text, style, dictionary, snippets, llm: llmConfig(s) });
  const wordsCount = countWords(p.polishedText);
  return {
    rawText: asr.text,
    polishedText: p.polishedText,
    language: asr.language,
    wordsCount,
    wpm: Math.round((wordsCount * 60000) / Math.max(1000, audio.durationMs)),
    fixesCount: p.fixesCount,
    durationMs: audio.durationMs,
    provider: p.provider,
    fallbackReason: p.fallbackReason,
  };
}

/** Lightweight credential check (lists models / hits /health). */
export async function testConnection(s: Settings): Promise<string> {
  const ping = async (url: string, headers: Record<string, string>, label: string) => {
    await request(url, { headers }, label, PING_TIMEOUT_MS);
    return `${label} connected.`;
  };
  const results: string[] = [];
  switch (s.asrProvider) {
    case 'groq':
      results.push(await ping(`${PROVIDER_URLS.groq}/models`, { Authorization: `Bearer ${s.keys.groq}` }, 'Groq'));
      break;
    case 'openai':
      results.push(await ping(`${PROVIDER_URLS.openai}/models`, { Authorization: `Bearer ${s.keys.openai}` }, 'OpenAI'));
      break;
    case 'deepgram':
      results.push(await ping(`${PROVIDER_URLS.deepgram}/projects`, { Authorization: `Token ${s.keys.deepgram}` }, 'Deepgram'));
      break;
    case 'custom':
      results.push(await ping(`${s.customBaseUrl.replace(/\/+$/, '')}/models`, s.keys.custom ? { Authorization: `Bearer ${s.keys.custom}` } : {}, 'Custom endpoint'));
      break;
    case 'server':
      results.push(await ping(`${s.serverUrl.replace(/\/+$/, '')}/health`, serverHeaders(s), 'VoxFlow server'));
      break;
  }
  const llm = llmConfig(s);
  if (llm && s.asrProvider !== 'server' && !(s.polishProvider === s.asrProvider)) {
    results.push(await ping(`${llm.baseUrl.replace(/\/+$/, '')}/models`, llm.apiKey ? { Authorization: `Bearer ${llm.apiKey}` } : {}, 'Polisher'));
  }
  return results.join(' ');
}
