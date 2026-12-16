import { Platform } from 'react-native';

// Mirrors app/src/index.css (VoxFlow Desktop matte dark palette).
export const C = {
  shell: '#141414',
  canvas: '#191919',
  card: '#1d1d1d',
  cardHi: '#222222',
  raised: '#262626',
  well: '#0d0d0d',
  cell: '#2e2e2e',
  border: 'rgba(255,255,255,0.08)',
  borderHi: 'rgba(255,255,255,0.14)',
  forest: '#0c3b36',
  forestHi: '#0f3f3a',
  track: '#1e524c',
  mint: '#8ed6cb',
  mintHi: '#9ce3d8',
  mint600: '#3f8f84',
  mint700: '#1e5f56',
  lilacBg: '#35234b',
  lilac: '#d4b8ff',
  text: '#f5f5f5',
  muted: '#9a9a9a',
  faint: '#6b6b6b',
  danger: '#ff8f85',
  dangerBg: '#3a1d1b',
} as const;

export const R = { sm: 10, md: 16, lg: 20, pill: 999 } as const;

export const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'ui-monospace, SFMono-Regular, Consolas, monospace' });
