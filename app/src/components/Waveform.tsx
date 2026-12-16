import { cn } from '../lib/utils';

/** 7-bar live RMS waveform. Bars are mirrored around the centre and scale with band energy. */
export function Waveform({
  bands,
  active,
  className,
  barClassName,
  height = 18,
  gap = 3,
  barWidth = 3,
}: {
  bands: number[];
  active: boolean;
  className?: string;
  barClassName?: string;
  height?: number;
  gap?: number;
  barWidth?: number;
}) {
  const vals = bands.length ? bands : [0, 0, 0, 0, 0, 0, 0];
  // emphasise centre bars for a natural "voice" silhouette
  const shape = [0.55, 0.75, 0.92, 1, 0.92, 0.75, 0.55];
  return (
    <div className={cn('flex items-center', className)} style={{ height, gap }}>
      {vals.slice(0, 7).map((v, i) => {
        const level = active ? Math.min(1, Math.sqrt(Math.max(0, v)) * 1.25) * shape[i] : 0;
        const h = Math.max(barWidth, level * height);
        return (
          <span
            key={i}
            className={cn('rounded-full bg-current transition-[height] duration-75 ease-out', barClassName)}
            style={{ width: barWidth, height: h, opacity: active ? 0.55 + level * 0.45 : 0.35 }}
          />
        );
      })}
    </div>
  );
}
