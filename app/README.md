# VoxFlow Desktop (Electron + React + TypeScript + Tailwind v4)

System-wide AI dictation shell for the local VoxFlow engine (`../engine`, `http://127.0.0.1:18421`).

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Vite dev server + esbuild watch for `electron/` + auto-restarting Electron |
| `npm run typecheck` | `tsc` for renderer (`tsconfig.json`) and main/preload (`tsconfig.node.json`) |
| `npm run build` | typecheck → `vite build` (→ `dist/`) → esbuild main/preload (→ `dist-electron/*.cjs`) |
| `npm start` | Run the built app (`electron .`) |
| `npm run package` | Build + `electron-builder` for the current OS (`package:win` / `:mac` / `:linux`) |
| `npm run icons` | Regenerate `resources/*.png` icons |

The engine is discovered automatically: if `/health` answers it is reused, otherwise
`engine/.venv/Scripts/python.exe` (or `.venv/bin/python`, then `python`/`py`/`python3`) runs `engine/main.py`.
Override with `VOXFLOW_ENGINE_DIR`, `VOXFLOW_PYTHON`, `VOXFLOW_PORT`. Set `VOXFLOW_DISABLE_UIOHOOK=1`
to force the `globalShortcut` fallback (toggle mode, no hold-to-talk).

## Layout

```
electron/
  main.ts           windows (hub + floating pill), tray, IPC, lifecycle
  engineManager.ts  sidecar discovery/spawn/health/restart + /ws/events fan-out
  dictation.ts      session orchestration: context → record → transcribe/polish → inject → history
  hotkeys.ts        uiohook-napi hold / double-tap / Esc gestures, globalShortcut fallback
  activeWindow.ts   foreground app detection + category/style/paste-chord resolution
  textInjector.ts   clipboard-safe paste with restore, selection capture, paste-last
  keySender.ts      native key chords (Win32 helper → uiohook → osascript/xdotool)
  winHelper.ts      persistent hidden PowerShell + Win32 shim (fast foreground/keys on Windows)
  store.ts          atomic JSON store (userData/voxflow-data.json) + insights
  preload.ts        typed contextBridge API (window.voxflow)
shared/types.ts     engine contract + store + bridge types
src/                React UI — `#/pill` floating pill, `/` hub (Home, Dictionary, Snippets,
                    Styles & Apps, Command Mode & Playground, Models & Engine, Settings)
```

## Platform notes

- **macOS**: grant Accessibility (hotkeys, paste, window titles) and Microphone permissions.
- **Linux**: install `xdotool` for active-window detection and paste fallback; the pill's
  hover click-through relies on Electron's `forward` option, which is limited on Linux.
- **Windows**: `Ctrl+Win` / `Alt+…` shortcuts send an unassigned mask key so releasing the
  modifier doesn't open the Start menu or activate an app's menu bar.
