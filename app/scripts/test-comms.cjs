// Regression tests for the engine, dictation and clipboard plumbing in the Electron main process.
const { build } = require('esbuild');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createServer } = require('node:http');
const { join } = require('node:path');
const test = require('node:test');
const { WebSocketServer } = require('ws');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Bundles main-process modules, replacing `electron` and any module named in `fakes` (e.g. './winHelper'). */
async function load(entry, { env = {}, ...fakes }) {
  const { outputFiles } = await build({
    stdin: { contents: `export * from '${entry}'`, resolveDir: join(__dirname, '../electron') },
    bundle: true, platform: 'node', format: 'cjs', write: false, external: ['uiohook-napi'],
    plugins: [{
      name: 'fakes',
      setup: (b) => b.onResolve({ filter: /./ }, (a) => (fakes[a.path] ? { path: a.path, external: true } : undefined)),
    }],
  });
  const saved = { ...process.env };
  Object.assign(process.env, env);
  const mod = {};
  new Function('module', 'require', '__filename', outputFiles[0].text)(mod, (name) => fakes[name] ?? require(name), __filename);
  process.env = saved;
  return mod.exports;
}

const ok = (data = {}) => ({ ok: true, status: 200, data });
const RESPONSE = { raw_text: 'hello', polished_text: 'Hello.', words_count: 1, wpm: 60, fixes_count: 0, duration_ms: 1000 };

async function controller(handler) {
  const { DictationController } = await load('./dictation', {
    electron: {},
    // the real helper starts PowerShell and would keep this test process alive
    './winHelper': { winHelper: { send: async () => ({ app: 'Notepad', title: 'x' }) } },
  });
  const calls = [];
  const engine = Object.assign(new EventEmitter(), {
    getStatus: () => ({ connection: 'connected' }),
    request: async (method, path, body) => {
      calls.push([path, body]);
      return handler(path, body, calls);
    },
  });
  const settings = {
    microphoneId: null, whisperMode: false, soundsEnabled: true, language: 'auto',
    asr: { backend: 'cloud', cloud_base_url: 'https://asr' }, polishing: { enabled: true, provider: 'ollama' },
  };
  const store = {
    settings,
    get: () => ({ settings, dictionary: [], snippets: [], styleRules: { categories: {}, appOverrides: [] } }),
    addHistory: (h) => h,
  };
  const log = [];
  const injector = {
    setLast() {},
    inject: async (t) => (log.push('inject ' + t), { ok: true }),
    captureSelection: async () => (log.push('capture'), 'selected'),
  };
  const d = new DictationController(engine, store, injector);
  const sounds = [];
  d.on('sound', (s) => sounds.push(s));
  return { d, engine, calls, sounds, log, paths: () => calls.map((c) => c[0].replace('/recording/', '')) };
}

test('a restart right after cancel waits for the microphone to be released', async () => {
  let open = false;
  let n = 0;
  const t = await controller(async (path) => {
    await sleep(20);
    if (path.endsWith('start')) {
      if (open) return { ok: false, status: 409, error: 'busy' };
      open = true;
      return ok({ session_id: 's' + ++n });
    }
    open = false;
    return ok();
  });
  const first = t.d.start({ source: 'hub' });
  const cancelled = t.d.cancel();
  assert.equal(t.d.getState().phase, 'idle'); // immediate feedback
  const second = t.d.start({ source: 'hub' });
  assert.equal((await first).error, 'cancelled');
  await cancelled;
  assert.equal((await second).ok, true);
  assert.deepEqual(t.paths(), ['start', 'cancel', 'start']);
  assert.equal(t.calls[1][1].session_id, 's1');
  assert.deepEqual(t.sounds, ['start', 'cancel', 'start']);
  assert.equal(t.d.isRecording(), true);
});

test('an orphaned engine session is released instead of blocking dictation', async () => {
  let orphaned = true;
  const t = await controller(async (path) => {
    if (path.endsWith('cancel')) return (orphaned = false), ok();
    return orphaned ? { ok: false, status: 409, error: 'A recording is already in progress.' } : ok({ session_id: 'a' });
  });
  assert.equal((await t.d.start({ source: 'hub' })).ok, true);
  assert.deepEqual(t.paths(), ['start', 'cancel', 'start']);
  assert.equal(t.calls[0][1].asr.cloud_base_url, 'https://asr'); // engine can connect early
});

test("another client's engine error does not abandon a live recording", async () => {
  const t = await controller(async () => ok({ session_id: 'a' }));
  await t.d.start({ source: 'hub' });
  t.engine.emit('event', { type: 'state', state: 'error', message: 'other' });
  assert.equal(t.d.isRecording(), true);
});

test('a failed start is reported once', async () => {
  const t = await controller(async () => {
    t.engine.emit('event', { type: 'state', state: 'error', message: 'mic' });
    return { ok: false, status: 503, error: 'mic' };
  });
  await t.d.start({ source: 'hub' });
  assert.deepEqual(t.sounds, ['start', 'error']);
  t.d.dismiss();
});

test('silence is not an error', async () => {
  const t = await controller(async (path) =>
    path.endsWith('start') ? ok({ session_id: 'a' }) : { ok: false, status: 422, error: 'No speech detected.' });
  await t.d.start({ source: 'hub' });
  assert.equal((await t.d.stop()).ok, false);
  assert.equal(t.d.getState().phase, 'done');
  assert.ok(!t.sounds.includes('error'));
});

test('Command Mode copies the selection after the hotkey is released', async () => {
  const t = await controller(async (path) => (path.endsWith('start') ? ok({ session_id: 'a' }) : ok(RESPONSE)));
  await t.d.start({ mode: 'command', source: 'pill' });
  assert.deepEqual(t.log, []);
  await t.d.stop();
  assert.deepEqual(t.log, ['capture', 'inject Hello.']);
  assert.equal(t.calls[1][1].app_context.selected_text, 'selected');
});

test('back-to-back dictations give the user their own clipboard back', async () => {
  let current = 'user data';
  const pasted = [];
  class ClipboardItem {
    constructor(p) { this.p = p; this.types = Object.keys(p); }
    async getType(t) { return this.p[t]; }
  }
  const electron = {
    ClipboardItem,
    Notification: { isSupported: () => false },
    clipboard: {
      read: async () => [new ClipboardItem({ 'text/plain': current })],
      write: async ([i]) => { current = i.p['text/plain']; },
      readText: async () => current,
      writeText: async (t) => { current = t; },
      clear: () => { current = ''; },
    },
  };
  const { TextInjector } = await load('./textInjector', {
    electron,
    './keySender': { sendChord: async (c) => { if (/C$/.test(c)) current = 'picked'; else pasted.push(current); return true; } },
  });
  const inj = new TextInjector();
  await inj.inject('one', { restoreDelayMs: 150 });
  await inj.inject('two', { restoreDelayMs: 150 });
  assert.equal(await inj.captureSelection(), 'picked');
  assert.deepEqual(pasted, ['one', 'two']);
  await sleep(250);
  assert.equal(current, 'user data');

  await inj.inject('three', { restoreDelayMs: 150 });
  current = 'copied meanwhile';
  await sleep(250);
  assert.equal(current, 'copied meanwhile');
});

test('engine manager: readable errors, tolerant health checks, live events', async () => {
  let healthy = true;
  const server = createServer((req, res) => {
    if (req.url === '/health') return healthy ? res.end('{"status":"ok"}') : res.writeHead(500).end();
    res.writeHead(422, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ detail: req.url === '/a' ? 'No speech detected.' : [{ loc: ['body', 'asr', 'backend'], msg: 'bad value' }] }));
  });
  const wss = new WebSocketServer({ server });
  wss.on('connection', (s) => s.send('{"type":"state","state":"idle"}'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { EngineManager } = await load('./engineManager', { electron: { app: {} }, env: { VOXFLOW_PORT: String(server.address().port) } });
  const m = new EngineManager();
  m.spawnEngine = async () => assert.fail('must not start a second engine');
  const realInterval = global.setInterval;
  let tick;
  global.setInterval = (fn) => ((tick = fn), realInterval(() => {}, 1e6));
  try {
    const event = new Promise((r) => m.once('event', r));
    await m.start();
    assert.equal((await event).state, 'idle');
    assert.equal((await m.request('GET', '/a')).error, 'No speech detected.');
    assert.equal((await m.request('GET', '/b')).error, 'asr.backend: bad value');
    healthy = false;
    await tick();
    await tick();
    assert.equal(m.getStatus().connection, 'connected');
    m.spawnEngine = async () => {};
    await tick();
    assert.equal(m.getStatus().connection, 'offline');
  } finally {
    global.setInterval = realInterval;
    m.stop();
    for (const c of wss.clients) c.terminate();
    server.closeAllConnections();
    server.close();
  }
});
