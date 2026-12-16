// Bundles the Electron main + preload processes with esbuild into dist-electron/*.cjs
import { build, context } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const watch = process.argv.includes('--watch');

/** @type {import('esbuild').BuildOptions} */
const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: watch ? 'inline' : false,
  minify: !watch,
  logLevel: 'info',
  outdir: path.join(root, 'dist-electron'),
  outExtension: { '.js': '.cjs' },
  external: ['electron', 'uiohook-napi', 'bufferutil', 'utf-8-validate'],
  define: { 'process.env.VOXFLOW_DEV': watch ? '"1"' : '""' },
};

const entryPoints = {
  main: path.join(root, 'electron/main.ts'),
  preload: path.join(root, 'electron/preload.ts'),
};

if (watch) {
  const ctx = await context({
    ...common,
    entryPoints,
    plugins: [
      {
        name: 'notify',
        setup(b) {
          b.onEnd((r) => {
            if (process.send) process.send({ type: 'rebuilt', errors: r.errors.length });
          });
        },
      },
    ],
  });
  await ctx.watch();
} else {
  await build({ ...common, entryPoints });
}
