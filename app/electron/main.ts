import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  powerMonitor,
  screen,
  shell,
  Tray,
  type IpcMainInvokeEvent,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AppData,
  DeepPartial,
  DictationState,
  DictionaryEntry,
  EngineEvent,
  EngineStatus,
  HubPage,
  Settings,
  Snippet,
  StartDictationOptions,
  StopDictationOptions,
  StyleRules,
  TransformPreset,
} from '../shared/types';
import { getForegroundWindow, resolveContext, warmActiveWindow } from './activeWindow';
import { DictationController } from './dictation';
import { EngineManager } from './engineManager';
import { HotkeyEngine } from './hotkeys';
import { displayAccelerator } from './keys';
import { SyncManager } from './syncManager';
import { DataStore } from './store';
import { TextInjector } from './textInjector';
import { winHelper } from './winHelper';

const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';
const DEV_URL = process.env.VITE_DEV_SERVER_URL;

const PILL_W = 440;
const PILL_H = 150;
const PILL_MARGIN = 10;

if (isWin) app.setAppUserModelId('dev.voxflow.app');

// ---------------- single instance ----------------
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let hubWindow: BrowserWindow | null = null;
let pillWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let trayHintShown = false;

let store: DataStore;
let engine: EngineManager;
let injector: TextInjector;
let dictation: DictationController;
let hotkeys: HotkeyEngine;

const appRoot = () => app.getAppPath();
const resourcePath = (...p: string[]) => path.join(appRoot(), 'resources', ...p);
const preloadPath = () => path.join(appRoot(), 'dist-electron', 'preload.cjs');

function loadRoute(win: BrowserWindow, route: '' | 'pill') {
  if (DEV_URL) {
    void win.loadURL(route ? `${DEV_URL}#/${route}` : DEV_URL);
  } else {
    void win.loadFile(path.join(appRoot(), 'dist', 'index.html'), route ? { hash: `/${route}` } : undefined);
  }
}

function hardenWebContents(win: BrowserWindow) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    const allowed = DEV_URL ? url.startsWith(DEV_URL) : url.startsWith('file://');
    if (!allowed) e.preventDefault();
  });
}

function send(w: BrowserWindow | null, channel: string, payload: unknown) {
  if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
}

function broadcast(channel: string, payload: unknown) {
  send(hubWindow, channel, payload);
  send(pillWindow, channel, payload);
}

const hubOnScreen = () => !!hubWindow && !hubWindow.isDestroyed() && hubWindow.isVisible() && !hubWindow.isMinimized();
let hubDataStale = false;

/** The full library can be megabytes: skip a hidden dashboard, and never send history to the pill. */
function broadcastData(data: AppData) {
  if (hubOnScreen()) send(hubWindow, 'data:changed', data);
  else hubDataStale = true;
  send(pillWindow, 'data:changed', { ...data, history: [] });
}

function refreshHubData() {
  if (!hubDataStale) return;
  hubDataStale = false;
  send(hubWindow, 'data:changed', store.get());
}

/** Load the chosen local model as soon as the engine is up, so the first dictation isn't slow. */
function preloadModel() {
  const { asr, remoteServer } = store.settings;
  const health = engine.getStatus().health;
  if (remoteServer?.enabled || asr.backend === 'cloud' || asr.backend === 'deepgram') return;
  if (health?.model_loaded && health.active_model === asr.backend) return;
  // answers 409 straight away when the model isn't downloaded
  void engine.request('POST', `/models/${asr.backend}/load`, undefined, 180_000).then((r) => {
    if (r.ok) void engine.refreshHealth();
  });
}

// ---------------- pill window ----------------
function pillBounds() {
  const cursor = screen.getCursorScreenPoint();
  const { workArea } = screen.getDisplayNearestPoint(cursor);
  return {
    x: Math.round(workArea.x + (workArea.width - PILL_W) / 2),
    y: Math.round(workArea.y + workArea.height - PILL_H - PILL_MARGIN),
    width: PILL_W,
    height: PILL_H,
  };
}

function createPillWindow() {
  pillWindow = new BrowserWindow({
    ...pillBounds(),
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    skipTaskbar: true,
    focusable: false,
    alwaysOnTop: true,
    show: false,
    type: isMac ? 'panel' : undefined,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
      spellcheck: false,
    },
  });
  pillWindow.setAlwaysOnTop(true, 'screen-saver', 1);
  pillWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  pillWindow.setIgnoreMouseEvents(true, { forward: true });
  hardenWebContents(pillWindow);
  loadRoute(pillWindow, 'pill');
  pillWindow.webContents.once('did-finish-load', () => updatePillVisibility());
  pillWindow.on('closed', () => {
    pillWindow = null;
  });
}

function positionPill() {
  if (!pillWindow || pillWindow.isDestroyed()) return;
  pillWindow.setBounds(pillBounds());
}

function updatePillVisibility() {
  if (!pillWindow || pillWindow.isDestroyed()) return;
  const phase = dictation?.getState().phase ?? 'idle';
  const shouldShow = store.settings.showPill || phase !== 'idle';
  if (shouldShow && !pillWindow.isVisible()) {
    positionPill();
    pillWindow.showInactive(); // never steal focus from the target app
    pillWindow.setAlwaysOnTop(true, 'screen-saver', 1);
  } else if (!shouldShow && pillWindow.isVisible()) {
    pillWindow.hide();
  }
}

// ---------------- hub window ----------------
function createHubWindow() {
  hubWindow = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 900,
    minHeight: 620,
    show: false,
    title: 'VoxFlow',
    backgroundColor: '#141414',
    icon: resourcePath('icon.png'),
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    titleBarOverlay: isMac ? undefined : { color: '#141414', symbolColor: '#a3a3a3', height: 44 },
    trafficLightPosition: isMac ? { x: 16, y: 14 } : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  hardenWebContents(hubWindow);
  loadRoute(hubWindow, '');
  hubWindow.once('ready-to-show', () => {
    if (!process.argv.includes('--hidden')) hubWindow?.show();
  });
  hubWindow.on('show', refreshHubData);
  hubWindow.on('restore', refreshHubData);
  hubWindow.on('close', (e) => {
    if (quitting || !store.settings.closeToTray) return;
    e.preventDefault();
    hubWindow?.hide();
    if (!trayHintShown && Notification.isSupported()) {
      trayHintShown = true;
      new Notification({
        title: 'VoxFlow is still running',
        body: `Dictate anywhere with ${displayAccelerator(store.settings.hotkeys.pushToTalk)}. Quit from the tray icon.`,
        silent: true,
      }).show();
    }
  });
  hubWindow.on('closed', () => {
    hubWindow = null;
  });
}

function showHub(page?: HubPage) {
  if (!hubWindow || hubWindow.isDestroyed()) createHubWindow();
  const w = hubWindow!;
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
  if (page) {
    if (w.webContents.isLoading()) w.webContents.once('did-finish-load', () => w.webContents.send('navigate', page));
    else w.webContents.send('navigate', page);
  }
}

// ---------------- tray ----------------
function trayImage(recording: boolean) {
  if (isMac) {
    const img = nativeImage.createFromPath(resourcePath('trayTemplate.png'));
    img.setTemplateImage(true);
    return img;
  }
  const img = nativeImage.createFromPath(resourcePath(recording ? 'trayRecording.png' : 'tray.png'));
  return img.isEmpty() ? nativeImage.createEmpty() : img.resize({ width: 16, height: 16, quality: 'best' });
}

function buildTrayMenu() {
  if (!tray) return;
  const st = dictation.getState();
  const recording = st.phase === 'recording';
  const engineStatus = engine.getStatus();
  const hk = store.settings.hotkeys;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `VoxFlow — engine ${engineStatus.connection}`, enabled: false },
      { type: 'separator' },
      { label: 'Show Dashboard', click: () => showHub() },
      {
        label: recording ? 'Stop Dictation' : 'Start Dictation',
        accelerator: undefined,
        sublabel: displayAccelerator(hk.pushToTalk),
        click: () => {
          if (recording) void dictation.stop();
          else void dictation.start({ source: 'tray', handsFree: true });
        },
      },
      {
        label: 'Show Floating Pill',
        type: 'checkbox',
        checked: store.settings.showPill,
        click: () => togglePill(),
      },
      {
        label: 'Paste Last Transcript',
        sublabel: displayAccelerator(hk.pasteLast),
        enabled: !!injector.getLast(),
        click: () => void pasteLast(),
      },
      { type: 'separator' },
      { label: 'Settings…', click: () => showHub('settings') },
      { label: 'Restart Engine', click: () => void engine.restart() },
      { type: 'separator' },
      {
        label: 'Quit VoxFlow',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.setImage(trayImage(recording));
  tray.setToolTip(recording ? 'VoxFlow — recording…' : 'VoxFlow');
}

function createTray() {
  tray = new Tray(trayImage(false));
  tray.setToolTip('VoxFlow');
  tray.on('click', () => {
    if (isMac) tray?.popUpContextMenu();
    else showHub();
  });
  buildTrayMenu();
}

function togglePill() {
  store.updateSettings({ showPill: !store.settings.showPill });
  updatePillVisibility();
  buildTrayMenu();
  return store.settings.showPill;
}

async function pasteLast() {
  const s = store.settings;
  const ctx = resolveContext(await getForegroundWindow(), store.get().styleRules);
  return injector.pasteLast({
    pasteChord: ctx.pasteChord,
    restoreClipboard: s.restoreClipboard,
    restoreDelayMs: s.clipboardRestoreDelayMs,
  });
}

// ---------------- IPC ----------------
function handle<T extends unknown[], R>(channel: string, fn: (...args: T) => R | Promise<R>) {
  ipcMain.handle(channel, (_e: IpcMainInvokeEvent, ...args: unknown[]) => fn(...(args as T)));
}

const ENGINE_PATH_ALLOW = /^\/(health|audio\/devices|recording\/(start|stop|cancel)|cloud\/test|polish|models(\/[\w.-]+(\/(download|load))?)?)$/;

function registerIpc() {
  const sync = new SyncManager(store);
  handle('sync:getStatus', () => sync.getStatus());
  handle('sync:signInWithGitHub', () => sync.signInWithGitHub());
  handle('sync:signInWithGoogle', () => sync.signInWithGoogle());
  handle('sync:signOut', () => sync.signOut());
  handle('sync:syncNow', () => sync.syncNow());
  handle('window:openModels', () => showHub('models'));
  // data
  handle('data:get', () => store.get());
  handle('data:insights', () => store.insights());
  handle('data:updateSettings', (patch: DeepPartial<Settings>) => {
    const prevHotkeys = JSON.stringify(store.settings.hotkeys);
    const data = store.updateSettings(patch);
    if (JSON.stringify(data.settings.hotkeys) !== prevHotkeys) hotkeys.update(data.settings.hotkeys);
    if (patch.launchAtLogin !== undefined) {
      app.setLoginItemSettings({ openAtLogin: data.settings.launchAtLogin, args: ['--hidden'] });
    }
    updatePillVisibility();
    buildTrayMenu();
    return data;
  });
  handle('data:upsertDictionary', (e: DictionaryEntry) => store.upsertDictionary(e));
  handle('data:removeDictionary', (id: string) => store.removeDictionary(id));
  handle('data:replaceDictionary', (entries: DictionaryEntry[]) => store.replaceDictionary(entries));
  handle('data:upsertSnippet', (s: Snippet) => store.upsertSnippet(s));
  handle('data:removeSnippet', (id: string) => store.removeSnippet(id));
  handle('data:setStyleRules', (r: StyleRules) => store.setStyleRules(r));
  handle('data:upsertTransform', (t: TransformPreset) => store.upsertTransform(t));
  handle('data:removeTransform', (id: string) => store.removeTransform(id));
  handle('data:setHistoryUndone', (id: string, undone: boolean) => {
    const data = store.setHistoryUndone(id, undone);
    const latest = data.history[0];
    if (latest && latest.id === id) injector.setLast(undone ? latest.raw_text : latest.polished_text);
    return data;
  });
  handle('data:removeHistory', (id: string) => store.removeHistory(id));
  handle('data:clearHistory', () => store.clearHistory());
  handle('data:resetStats', () => store.resetStats());

  // engine
  handle('engine:status', () => engine.getStatus());
  handle('engine:restart', () => engine.restart());
  handle('engine:request', async (method: 'GET' | 'POST' | 'DELETE', urlPath: string, body?: unknown) => {
    if (!['GET', 'POST', 'DELETE'].includes(method) || typeof urlPath !== 'string' || !ENGINE_PATH_ALLOW.test(urlPath)) {
      return { ok: false, status: 0, error: `Blocked engine path: ${urlPath}` };
    }
    const timeout = urlPath.includes('/load') ? 180_000 : urlPath === '/polish' ? 30_000 : 15_000;
    const r = await engine.request(method, urlPath, body, timeout);
    if (urlPath.includes('/load') || method === 'DELETE') void engine.refreshHealth();
    return r;
  });

  // dictation
  handle('dictation:state', () => dictation.getState());
  handle('dictation:start', (opts?: StartDictationOptions) => dictation.start(opts));
  handle('dictation:stop', (opts?: StopDictationOptions) => dictation.stop(opts));
  handle('dictation:cancel', () => dictation.cancel());
  handle('dictation:toggle', async () => {
    const st = dictation.getState();
    if (st.phase === 'recording') await dictation.stop();
    else if (st.phase === 'error') dictation.dismiss();
    else if (st.phase === 'idle' || st.phase === 'done') await dictation.start({ source: 'pill', handsFree: true });
  });

  // context
  handle('context:detect', async () => resolveContext(await getForegroundWindow(), store.get().styleRules));

  // hotkeys
  handle('hotkeys:status', () => hotkeys.status());
  handle('hotkeys:suspend', (s: boolean) => hotkeys.setSuspended(!!s));

  // pill
  ipcMain.on('pill:set-interactive', (_e, interactive: boolean) => {
    if (!pillWindow || pillWindow.isDestroyed()) return;
    if (interactive) pillWindow.setIgnoreMouseEvents(false);
    else pillWindow.setIgnoreMouseEvents(true, { forward: true });
  });
  handle('pill:toggle', () => togglePill());

  // clipboard
  handle('clipboard:copy', (text: string) => clipboard.writeText(String(text ?? '')));
  handle('clipboard:pasteLast', () => pasteLast());

  // window / app
  handle('app:openExternal', async (url: string) => {
    if (/^https?:\/\//i.test(url)) await shell.openExternal(url);
  });
  handle('app:quit', () => {
    quitting = true;
    app.quit();
  });

  // files
  handle('files:saveText', async (defaultName: string, content: string) => {
    const opts = { defaultPath: defaultName };
    const r = hubWindow ? await dialog.showSaveDialog(hubWindow, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return false;
    fs.writeFileSync(r.filePath, content, 'utf8');
    return true;
  });
  handle('files:openText', async (filters?: { name: string; extensions: string[] }[]) => {
    const opts: Electron.OpenDialogOptions = { properties: ['openFile'], filters };
    const r = hubWindow ? await dialog.showOpenDialog(hubWindow, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths[0]) return null;
    return fs.readFileSync(r.filePaths[0], 'utf8');
  });
}

// ---------------- boot ----------------
app.on('second-instance', () => showHub());

app.on('before-quit', () => {
  quitting = true;
});

app.on('will-quit', () => {
  hotkeys?.dispose();
  engine?.stop();
  store?.flush();
  winHelper.dispose();
});

app.on('window-all-closed', () => {
  // keep running in the tray
});

app.on('activate', () => showHub());

app.whenReady().then(async () => {
  if (isMac) app.dock?.hide();
  Menu.setApplicationMenu(null);

  store = new DataStore();
  engine = new EngineManager();
  injector = new TextInjector();
  dictation = new DictationController(engine, store, injector);
  const recent = store.get().history[0];
  if (recent) injector.setLast(recent.undone ? recent.raw_text : recent.polished_text);

  hotkeys = new HotkeyEngine(
    {
      start: (mode, handsFree) => void dictation.start({ mode, handsFree, source: 'hotkey' }),
      stop: () => void dictation.stop(),
      lock: () => dictation.lock(),
      cancel: () => void dictation.cancel(),
      pasteLast: () => void pasteLast(),
      isRecording: () => dictation.isRecording(),
      isHandsFree: () => dictation.isHandsFree(),
    },
    store.settings.hotkeys,
  );

  registerIpc();
  createPillWindow();
  createHubWindow();
  createTray();
  warmActiveWindow();
  hotkeys.start();
  const hk = hotkeys.status();
  if (hk.errors.length) console.warn('[hotkeys]', hk.backend, hk.errors.join('; '));

  // fan-out
  store.on('changed', broadcastData);
  let engineUp = false;
  engine.on('status', (s: EngineStatus) => {
    broadcast('engine:status', s);
    buildTrayMenu();
    const up = s.connection === 'connected';
    if (up && !engineUp) preloadModel();
    engineUp = up;
  });
  engine.on('event', (e: EngineEvent) => {
    // level meters arrive ~33 times a second; don't wake a hidden dashboard for them
    if (e.type !== 'audio_level' || hubOnScreen()) send(hubWindow, 'engine:event', e);
    send(pillWindow, 'engine:event', e);
  });
  let lastPhase: DictationState['phase'] = 'idle';
  dictation.on('state', (s: DictationState) => {
    broadcast('dictation:state', s);
    if (s.phase === 'recording' && lastPhase !== 'recording') positionPill();
    if ((s.phase === 'recording') !== (lastPhase === 'recording')) {
      hotkeys.onRecordingChanged(s.phase === 'recording');
      buildTrayMenu();
    }
    lastPhase = s.phase;
    updatePillVisibility();
  });
  dictation.on('sound', (name: string) => {
    if (pillWindow && !pillWindow.isDestroyed()) pillWindow.webContents.send('dictation:sound', name);
  });

  powerMonitor.on('lock-screen', () => {
    // the hotkey release will never arrive, so don't keep the microphone open behind the lock screen
    if (dictation.isRecording()) void dictation.stop({ inject: false });
    hotkeys.resetKeys();
  });
  powerMonitor.on('unlock-screen', () => hotkeys.resetKeys());
  powerMonitor.on('resume', () => hotkeys.resetKeys());

  screen.on('display-metrics-changed', positionPill);
  screen.on('display-added', positionPill);
  screen.on('display-removed', positionPill);

  await engine.start();
});
