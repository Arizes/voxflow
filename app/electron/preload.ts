import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { VoxflowBridge } from '../shared/types';

const invoke = <T>(channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args) as Promise<T>;

function listen<T>(channel: string, cb: (payload: T) => void) {
  const handler = (_e: IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

const bridge: VoxflowBridge = {
  platform: process.platform,
  sync: {
    getStatus: () => invoke('sync:getStatus'),
    signInWithGitHub: () => invoke('sync:signInWithGitHub'),
    signInWithGoogle: () => invoke('sync:signInWithGoogle'),
    signOut: () => invoke('sync:signOut'),
    syncNow: () => invoke('sync:syncNow'),
  },
  data: {
    get: () => invoke('data:get'),
    insights: () => invoke('data:insights'),
    updateSettings: (patch) => invoke('data:updateSettings', patch),
    upsertDictionary: (e) => invoke('data:upsertDictionary', e),
    removeDictionary: (id) => invoke('data:removeDictionary', id),
    replaceDictionary: (entries) => invoke('data:replaceDictionary', entries),
    upsertSnippet: (s) => invoke('data:upsertSnippet', s),
    removeSnippet: (id) => invoke('data:removeSnippet', id),
    setStyleRules: (r) => invoke('data:setStyleRules', r),
    upsertTransform: (t) => invoke('data:upsertTransform', t),
    removeTransform: (id) => invoke('data:removeTransform', id),
    setHistoryUndone: (id, undone) => invoke('data:setHistoryUndone', id, undone),
    removeHistory: (id) => invoke('data:removeHistory', id),
    clearHistory: () => invoke('data:clearHistory'),
    resetStats: () => invoke('data:resetStats'),
    onChanged: (cb) => listen('data:changed', cb),
  },
  engine: {
    status: () => invoke('engine:status'),
    request: (method, path, body) => invoke('engine:request', method, path, body),
    restart: () => invoke('engine:restart'),
    onStatus: (cb) => listen('engine:status', cb),
    onEvent: (cb) => listen('engine:event', cb),
  },
  dictation: {
    state: () => invoke('dictation:state'),
    start: (opts) => invoke('dictation:start', opts),
    stop: (opts) => invoke('dictation:stop', opts),
    cancel: () => invoke('dictation:cancel'),
    toggle: () => invoke('dictation:toggle'),
    onState: (cb) => listen('dictation:state', cb),
    onSound: (cb) => listen('dictation:sound', cb),
  },
  context: {
    detect: () => invoke('context:detect'),
  },
  hotkeys: {
    status: () => invoke('hotkeys:status'),
    suspend: (s) => invoke('hotkeys:suspend', s),
  },
  pill: {
    setInteractive: (interactive) => ipcRenderer.send('pill:set-interactive', interactive),
    toggle: () => invoke('pill:toggle'),
  },
  clipboard: {
    copy: (text) => invoke('clipboard:copy', text),
    pasteLast: () => invoke('clipboard:pasteLast'),
  },
  window: {
    openModels: () => invoke('window:openModels'),
    onNavigate: (cb) => listen('navigate', cb),
    openExternal: (url) => invoke('app:openExternal', url),
    quit: () => invoke('app:quit'),
  },
  files: {
    saveText: (name, content) => invoke('files:saveText', name, content),
    openText: (filters) => invoke('files:openText', filters),
  },
};

contextBridge.exposeInMainWorld('voxflow', bridge);
