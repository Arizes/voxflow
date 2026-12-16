import { cn } from '../lib/utils';

/*
 * Die-cut sticker illustrations. Each one is drawn on a thick white
 * "sticker backing" with a hairline dark keyline, then tilted slightly.
 */

const INK = '#141414';
const PAPER = '#fbf7ee';
const ORANGE = '#f4a35a';
const RED = '#e4572e';
const LILAC = '#d4c2f7';
const MINT = '#9ce3d8';

function Backing({ x, y, w, h, r }: { x: number; y: number; w: number; h: number; r: number }) {
  return (
    <>
      <rect x={x - 7} y={y - 7} width={w + 14} height={h + 14} rx={r + 7} fill="#ffffff" />
      <rect x={x - 7} y={y - 7} width={w + 14} height={h + 14} rx={r + 7} fill="none" stroke="#000" strokeOpacity="0.12" strokeWidth="1" />
    </>
  );
}

export function ComicSticker({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 124" className={cn('sticker', className)} aria-hidden>
      <g transform="rotate(-5 50 62)">
        <Backing x={12} y={10} w={76} h={104} r={7} />
        <rect x={12} y={10} width={76} height={104} rx={6} fill={INK} />
        {/* top panel: starburst */}
        <rect x={17} y={15} width={66} height={44} rx={3} fill={ORANGE} />
        <path
          d="M50 22l4.2 8.6 9.2-3.4-3.4 9.2 8.6 4.2-8.6 4.2 3.4 9.2-9.2-3.4L50 59l-4.2-8.6-9.2 3.4 3.4-9.2-8.6-4.2 8.6-4.2-3.4-9.2 9.2 3.4z"
          fill={PAPER}
          stroke={INK}
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path d="M48.6 32h2.8l-.5 10h-1.8z M50 44.2a1.7 1.7 0 1 1 0 3.4a1.7 1.7 0 0 1 0-3.4z" fill={INK} />
        {/* bottom-left: speech bubble */}
        <rect x={17} y={63} width={31} height={46} rx={3} fill={LILAC} />
        <path d="M22 79c0-5 4-8 10.5-8S43 74 43 79s-4 8-10.5 8c-1.6 0-3-.2-4.3-.6L23.5 89l1.4-4.2C23 83.3 22 81.3 22 79z" fill={PAPER} stroke={INK} strokeWidth="2" strokeLinejoin="round" />
        <circle cx={28} cy={79} r={1.4} fill={INK} />
        <circle cx={32.5} cy={79} r={1.4} fill={INK} />
        <circle cx={37} cy={79} r={1.4} fill={INK} />
        <path d="M22 98h21M22 103h14" stroke={INK} strokeOpacity="0.35" strokeWidth="2" strokeLinecap="round" />
        {/* bottom-right: lightning */}
        <rect x={52} y={63} width={31} height={46} rx={3} fill={RED} />
        <path d="M70 68l-9.5 20h7l-3.5 17 12-23h-7.5L74 68z" fill={PAPER} stroke={INK} strokeWidth="2" strokeLinejoin="round" />
      </g>
    </svg>
  );
}

export function NotebookSticker({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 124" className={cn('sticker', className)} aria-hidden>
      <g transform="rotate(-6 50 62)">
        <Backing x={14} y={12} w={74} h={100} r={8} />
        <rect x={14} y={12} width={74} height={100} rx={7} fill={MINT} stroke={INK} strokeWidth="2.5" />
        <rect x={14} y={12} width={14} height={100} rx={6} fill="#5fb5a8" stroke={INK} strokeWidth="2.5" />
        {[24, 38, 52, 66, 80, 94].map((y) => (
          <rect key={y} x={9} y={y} width={12} height={5} rx={2.5} fill={PAPER} stroke={INK} strokeWidth="2" />
        ))}
        <rect x={38} y={30} width={40} height={22} rx={3} fill={PAPER} stroke={INK} strokeWidth="2" />
        <path d="M44 38h28M44 44h18" stroke={INK} strokeWidth="2" strokeLinecap="round" />
        <path d="M38 70h40M38 80h40M38 90h26" stroke={INK} strokeOpacity="0.4" strokeWidth="2" strokeLinecap="round" />
        <path d="M74 96l4-12 3 1-4 12-3.5 1.6z" fill={ORANGE} stroke={INK} strokeWidth="1.6" strokeLinejoin="round" />
      </g>
    </svg>
  );
}

export function TurntableSticker({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 140 108" className={cn('sticker', className)} aria-hidden>
      <g transform="rotate(5 70 54)">
        <Backing x={10} y={12} w={120} h={84} r={9} />
        <rect x={10} y={12} width={120} height={84} rx={8} fill={LILAC} stroke={INK} strokeWidth="2.5" />
        {/* record */}
        <circle cx={52} cy={54} r={34} fill={INK} />
        <circle cx={52} cy={54} r={27} fill="none" stroke="#3a3a3a" strokeWidth="1.4" />
        <circle cx={52} cy={54} r={20} fill="none" stroke="#3a3a3a" strokeWidth="1.4" />
        <path d="M30 40a26 26 0 0 1 14-10" stroke="#ffffff" strokeOpacity="0.35" strokeWidth="2.5" strokeLinecap="round" fill="none" />
        <circle cx={52} cy={54} r={10} fill={RED} />
        <circle cx={52} cy={54} r={2.2} fill={PAPER} />
        {/* tone arm */}
        <circle cx={108} cy={28} r={6.5} fill={ORANGE} stroke={INK} strokeWidth="2.2" />
        <path d="M108 34v30l-8 10" stroke={ORANGE} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        <path d="M108 34v30l-8 10" stroke={INK} strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" fill="none" opacity="0.5" />
        <rect x={94} y={72} width={11} height={8} rx={2} transform="rotate(-40 99.5 76)" fill={ORANGE} stroke={INK} strokeWidth="2" />
        <circle cx={118} cy={86} r={3.6} fill={PAPER} stroke={INK} strokeWidth="2" />
      </g>
    </svg>
  );
}
