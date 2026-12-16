// Generates VoxFlow app + tray icons (PNG) with zero dependencies.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'resources');
mkdirSync(out, { recursive: true });

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x + 0.5, y + 0.5, size);
      const i = y * (size * 4 + 1) + 1 + x * 4;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b; raw[i + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}
// signed distance to rounded rect centred at (cx,cy) with half extents (hw,hh) radius r
const sdRoundRect = (x, y, cx, cy, hw, hh, r) => {
  const qx = Math.abs(x - cx) - (hw - r), qy = Math.abs(y - cy) - (hh - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const cover = (d, aa) => Math.max(0, Math.min(1, 0.5 - d / aa));
const BARS = [0.34, 0.62, 0.92, 0.62, 0.34];

function bars(x, y, s, padFrac) {
  const inner = s * (1 - padFrac * 2);
  const gap = inner / BARS.length;
  const w = gap * 0.52;
  let best = 1e9, idx = 0;
  BARS.forEach((h, i) => {
    const cx = s * padFrac + gap * (i + 0.5);
    const hh = (inner * h) / 2;
    const d = sdRoundRect(x, y, cx, s / 2, w / 2, hh, w / 2);
    if (d < best) { best = d; idx = i; }
  });
  return { d: best, idx };
}
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const EMERALD = [52, 211, 153], VIOLET = [167, 139, 250];

function appIcon(x, y, s) {
  const bg = sdRoundRect(x, y, s / 2, s / 2, s * 0.46, s * 0.46, s * 0.22);
  const bgA = cover(bg, 1.2);
  const t = (x + y) / (2 * s);
  const base = mix([24, 24, 30], [10, 10, 14], t);
  const { d, idx } = bars(x, y, s, 0.24);
  const bc = cover(d, 1.2);
  const col = mix(EMERALD, VIOLET, idx / (BARS.length - 1));
  const rgb = mix(base, col, bc);
  return [...rgb, Math.round(255 * bgA)];
}
function trayIcon(color) {
  return (x, y, s) => {
    const { d } = bars(x, y, s, 0.06);
    return [...color, Math.round(255 * cover(d, 1))];
  };
}

writeFileSync(path.join(out, 'icon.png'), png(512, appIcon));
writeFileSync(path.join(out, 'tray.png'), png(32, trayIcon([236, 253, 245])));
writeFileSync(path.join(out, 'trayRecording.png'), png(32, trayIcon([52, 211, 153])));
writeFileSync(path.join(out, 'trayTemplate.png'), png(22, trayIcon([0, 0, 0])));
writeFileSync(path.join(out, 'trayTemplate@2x.png'), png(44, trayIcon([0, 0, 0])));
console.log('icons written to', out);
