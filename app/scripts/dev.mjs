// Dev runner: Vite dev server + esbuild watch for Electron main/preload + auto-restarting Electron.
import { createServer } from 'vite';
import { fork, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const electronBin = require('electron');

const server = await createServer({ root, configFile: path.join(root, 'vite.config.ts') });
await server.listen();
const url = server.resolvedUrls?.local?.[0] ?? 'http://127.0.0.1:5183/';
console.log(`[dev] renderer at ${url}`);

let electronProc = null;
let restarting = false;

function startElectron() {
  electronProc = spawn(electronBin, ['.'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, VITE_DEV_SERVER_URL: url, VOXFLOW_DEV: '1' },
  });
  electronProc.on('exit', () => {
    if (!restarting) {
      watcher.kill();
      server.close().then(() => process.exit(0));
    }
  });
}

function restartElectron() {
  if (!electronProc) return startElectron();
  restarting = true;
  electronProc.once('exit', () => {
    restarting = false;
    startElectron();
  });
  electronProc.kill();
}

const watcher = fork(path.join(root, 'scripts/build-electron.mjs'), ['--watch'], { cwd: root });
watcher.on('message', (m) => {
  if (m?.type === 'rebuilt' && m.errors === 0) restartElectron();
});

process.on('SIGINT', () => {
  restarting = true;
  electronProc?.kill();
  watcher.kill();
  server.close().then(() => process.exit(0));
});
