import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppData,
  AudioLevelEvent,
  DictationState,
  DownloadProgressEvent,
  EngineModel,
  EngineStatus,
  HotkeyStatus,
  Insights,
  VoxflowBridge,
} from '../../shared/types';

declare global {
  interface Window {
    voxflow?: VoxflowBridge;
  }
}

export const hasBridge = typeof window !== 'undefined' && !!window.voxflow;

export function vf(): VoxflowBridge {
  if (!window.voxflow) throw new Error('VoxFlow bridge unavailable — run inside the Electron app.');
  return window.voxflow;
}

export const isMac = () => window.voxflow?.platform === 'darwin';

// ---------------- hooks ----------------

export function useAppData(): AppData | null {
  const [data, setData] = useState<AppData | null>(null);
  useEffect(() => {
    if (!hasBridge) return;
    let alive = true;
    vf().data.get().then((d) => alive && setData(d));
    const off = vf().data.onChanged((d) => setData(d));
    return () => {
      alive = false;
      off();
    };
  }, []);
  return data;
}

export function useInsights(data: AppData | null): Insights | null {
  const [ins, setIns] = useState<Insights | null>(null);
  useEffect(() => {
    if (!hasBridge) return;
    vf().data.insights().then(setIns);
  }, [data?.stats]);
  return ins;
}

export function useEngineStatus(): EngineStatus | null {
  const [s, setS] = useState<EngineStatus | null>(null);
  useEffect(() => {
    if (!hasBridge) return;
    vf().engine.status().then(setS);
    return vf().engine.onStatus(setS);
  }, []);
  return s;
}

export const IDLE_DICTATION: DictationState = {
  phase: 'idle',
  mode: 'dictation',
  handsFree: false,
  startedAt: null,
  source: null,
  message: '',
  fallbackText: null,
  lastText: null,
  appName: null,
  category: null,
};

export function useDictationState(): DictationState {
  const [s, setS] = useState<DictationState>(IDLE_DICTATION);
  useEffect(() => {
    if (!hasBridge) return;
    vf().dictation.state().then(setS);
    return vf().dictation.onState(setS);
  }, []);
  return s;
}

const SILENT_BANDS = [0, 0, 0, 0, 0, 0, 0];

/** Live audio level (RMS + 7 bands), smoothed with attack/release so bars feel organic. */
export function useAudioLevel(active: boolean) {
  const [level, setLevel] = useState<{ rms: number; bands: number[]; speech: boolean }>({
    rms: 0,
    bands: SILENT_BANDS,
    speech: false,
  });
  const target = useRef<AudioLevelEvent | null>(null);
  const current = useRef<number[]>([...SILENT_BANDS]);
  const rmsRef = useRef(0);

  useEffect(() => {
    if (!hasBridge) return;
    return vf().engine.onEvent((e) => {
      if (e.type === 'audio_level') target.current = e;
    });
  }, []);

  useEffect(() => {
    if (!active) {
      target.current = null;
      current.current = [...SILENT_BANDS];
      setLevel({ rms: 0, bands: SILENT_BANDS, speech: false });
      return;
    }
    let raf = 0;
    const tick = () => {
      const t = target.current;
      const goal = t?.bands?.length ? t.bands : SILENT_BANDS;
      const next = current.current.map((v, i) => {
        const g = Math.min(1, Math.max(0, goal[i] ?? 0));
        const k = g > v ? 0.55 : 0.16; // fast attack, slow release
        return v + (g - v) * k;
      });
      current.current = next;
      const r = t ? Math.min(1, t.rms * 6) : 0;
      rmsRef.current += (r - rmsRef.current) * 0.3;
      if (t) target.current = { ...t, bands: t.bands.map((b) => b * 0.9), rms: t.rms * 0.9 };
      setLevel({ rms: rmsRef.current, bands: next, speech: !!t?.speech_detected });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active]);

  return level;
}

export function useHotkeyStatus(): HotkeyStatus | null {
  const [s, setS] = useState<HotkeyStatus | null>(null);
  useEffect(() => {
    if (!hasBridge) return;
    vf().hotkeys.status().then(setS);
    const t = setInterval(() => vf().hotkeys.status().then(setS), 5000);
    return () => clearInterval(t);
  }, []);
  return s;
}

/** Models list with live download progress from the WebSocket. */
export function useModels(connected: boolean) {
  const [models, setModels] = useState<EngineModel[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!hasBridge) return;
    setLoading(true);
    const r = await vf().engine.request<{ models: EngineModel[] }>('GET', '/models');
    setLoading(false);
    if (r.ok && r.data) {
      setModels(r.data.models);
      setError(null);
    } else setError(r.error ?? 'Failed to load models');
  }, []);

  useEffect(() => {
    if (connected) void refresh();
  }, [connected, refresh]);

  useEffect(() => {
    if (!hasBridge) return;
    return vf().engine.onEvent((e) => {
      if (e.type !== 'download_progress') return;
      const ev = e as DownloadProgressEvent;
      setModels((ms) =>
        ms.map((m) =>
          m.id === ev.model_id
            ? {
                ...m,
                downloading: ev.status === 'downloading',
                installed: ev.status === 'installed' ? true : m.installed,
                download_progress: ev.progress,
              }
            : m,
        ),
      );
      if (ev.status === 'error') setError(ev.error ?? `Download failed for ${ev.model_id}`);
      if (ev.status !== 'downloading') void refresh();
    });
  }, [refresh]);

  return { models, error, loading, refresh, setError };
}

export function useNow(active: boolean, intervalMs = 250) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [active, intervalMs]);
  return now;
}
