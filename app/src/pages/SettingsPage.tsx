import { AccountSync } from '../components/AccountSync';
import { AlertTriangle, Keyboard, Lock, Mic, RefreshCw, ShieldCheck, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { AppData, AudioDevice, DeepPartial, EngineStatus, HotkeySettings, Settings } from '../../shared/types';
import { HotkeyRecorder } from '../components/HotkeyRecorder';
import { Badge, Button, Card, CardHeader, Input, PageHeader, Select, SettingRow, Toggle } from '../components/ui';
import { useHotkeyStatus, vf } from '../lib/bridge';
import { cn } from '../lib/utils';

const LANGUAGES = [
  ['auto', 'Auto-detect'],
  ['en', 'English'],
  ['de', 'German'],
  ['fr', 'French'],
  ['es', 'Spanish'],
  ['it', 'Italian'],
  ['pt', 'Portuguese'],
  ['nl', 'Dutch'],
  ['pl', 'Polish'],
  ['sv', 'Swedish'],
  ['da', 'Danish'],
  ['fi', 'Finnish'],
  ['cs', 'Czech'],
  ['ro', 'Romanian'],
  ['uk', 'Ukrainian'],
  ['ru', 'Russian'],
  ['ja', 'Japanese'],
  ['zh', 'Chinese'],
  ['ko', 'Korean'],
  ['hi', 'Hindi'],
  ['ar', 'Arabic'],
  ['tr', 'Turkish'],
];

const RETENTION = [
  [-1, 'Never save history'],
  [1, '24 hours'],
  [7, '7 days'],
  [30, '30 days'],
  [90, '90 days'],
  [365, '1 year'],
  [0, 'Forever'],
] as const;

export function SettingsPage({ data, status }: { data: AppData; status: EngineStatus | null }) {
  const s = data.settings;
  const hk = useHotkeyStatus();
  const platform = vf().platform;
  const [devices, setDevices] = useState<AudioDevice[]>([]);
  const [devError, setDevError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const connected = status?.connection === 'connected';

  const update = (patch: DeepPartial<Settings>) => vf().data.updateSettings(patch);
  const setHotkey = useCallback(
    (key: keyof HotkeySettings) => (v: string) => vf().data.updateSettings({ hotkeys: { [key]: v } as Partial<HotkeySettings> }),
    [],
  );

  const loadDevices = useCallback(async () => {
    const r = await vf().engine.request<{ devices: AudioDevice[] }>('GET', '/audio/devices');
    if (r.ok && r.data) {
      setDevices(r.data.devices);
      setDevError(null);
    } else setDevError(r.error ?? 'Could not list microphones');
  }, []);

  useEffect(() => {
    if (connected) void loadDevices();
  }, [connected, loadDevices]);

  const pttPresets = platform === 'darwin' ? ['Ctrl+Space', 'Alt+Space', 'Ctrl+Cmd'] : platform === 'win32' ? ['Ctrl+Space', 'Alt+Space', 'Ctrl+Win'] : ['Ctrl+Space', 'Alt+Space', 'Ctrl+Super'];

  return (
    <div className="space-y-5">
      <PageHeader title="Settings" description="Shortcuts, microphone, language and privacy. Changes save instantly." />

      <AccountSync config={s.sync!} />
      <Card>
        <CardHeader
          title="Keyboard shortcuts"
          description="Hold to talk, double-tap to lock hands-free, tap again to finish. Esc cancels without pasting."
          icon={<Keyboard className="size-4" />}
          actions={
            hk && (
              <Badge tone={hk.backend === 'uiohook' ? 'mint' : hk.backend === 'globalShortcut' ? 'amber' : 'red'}>
                {hk.backend === 'uiohook' ? 'Native hook · hold supported' : hk.backend === 'globalShortcut' ? 'Fallback · toggle mode' : 'Hotkeys unavailable'}
              </Badge>
            )
          }
        />
        {hk && hk.errors.length > 0 && (
          <div className="mx-5 mb-2 flex gap-2 rounded-lg border border-amber-500/15 bg-amber-500/[0.05] px-3 py-2 text-[11.5px] text-amber-200/90">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <div className="space-y-0.5">
              {hk.errors.map((e, i) => (
                <div key={i}>{e}</div>
              ))}
            </div>
          </div>
        )}
        <div>
          <SettingRow
            title="Push-to-talk / hands-free"
            description={
              <span className="flex flex-wrap items-center gap-1">
                Presets:
                {pttPresets.map((p) => (
                  <button
                    key={p}
                    onClick={() => setHotkey('pushToTalk')(p)}
                    className={cn(
                      'rounded px-1.5 py-px font-mono text-[10.5px] transition-colors',
                      s.hotkeys.pushToTalk === p ? 'bg-forest text-mint-200' : 'bg-white/[0.04] text-neutral-400 hover:text-neutral-200',
                    )}
                  >
                    {p}
                  </button>
                ))}
              </span>
            }
          >
            <HotkeyRecorder value={s.hotkeys.pushToTalk} onChange={setHotkey('pushToTalk')} />
          </SettingRow>
          {platform === 'win32' && /alt\+space/i.test(s.hotkeys.pushToTalk) && (
            <div className="mx-5 mb-2 text-[11px] text-amber-300/80">Alt+Space also opens the Windows system menu in some apps — Ctrl+Space or Ctrl+Win are safer.</div>
          )}
          <SettingRow title="Command Mode" description="Select text, hold this and speak an instruction (“make it more concise”).">
            <HotkeyRecorder value={s.hotkeys.commandMode} onChange={setHotkey('commandMode')} />
          </SettingRow>
          <SettingRow title="Paste last transcript" description="Re-inserts your most recent dictation into the focused app.">
            <HotkeyRecorder value={s.hotkeys.pasteLast} onChange={setHotkey('pasteLast')} />
          </SettingRow>
          <SettingRow title="Hold threshold" description="Hold longer than this for push-to-talk; shorter presses count as taps.">
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={250}
                max={1000}
                step={50}
                value={s.hotkeys.holdThresholdMs}
                onChange={(e) => update({ hotkeys: { holdThresholdMs: Number(e.target.value) } })}
                className="w-36 accent-mint-400"
              />
              <span className="w-14 text-right font-mono text-xs text-neutral-400">{s.hotkeys.holdThresholdMs} ms</span>
            </div>
          </SettingRow>
          <SettingRow title="Double-tap window" description="Two taps within this window lock hands-free recording.">
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={250}
                max={800}
                step={50}
                value={s.hotkeys.doubleTapWindowMs}
                onChange={(e) => update({ hotkeys: { doubleTapWindowMs: Number(e.target.value) } })}
                className="w-36 accent-mint-400"
              />
              <span className="w-14 text-right font-mono text-xs text-neutral-400">{s.hotkeys.doubleTapWindowMs} ms</span>
            </div>
          </SettingRow>
        </div>
      </Card>

      <Card>
        <CardHeader title="Microphone & language" icon={<Mic className="size-4" />} />
        <div>
          <SettingRow title="Microphone" description={devError ?? (connected ? 'Captured by the local engine at 16 kHz.' : 'Engine offline — showing saved choice.')}>
            <div className="flex items-center gap-2">
              <Select
                className="w-64"
                value={s.microphoneId === null ? '' : String(s.microphoneId)}
                onChange={(e) => update({ microphoneId: e.target.value === '' ? null : Number(e.target.value) })}
              >
                <option value="">System default</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                    {d.is_default ? ' (default)' : ''}
                  </option>
                ))}
                {s.microphoneId !== null && !devices.some((d) => d.id === s.microphoneId) && <option value={s.microphoneId}>Device #{s.microphoneId}</option>}
              </Select>
              <Button size="icon" variant="ghost" onClick={loadDevices} disabled={!connected} icon={<RefreshCw className="size-3.5" />} />
            </div>
          </SettingRow>
          <SettingRow title="Language" description="Auto-detect works best with multilingual models (Parakeet v3, Whisper).">
            <Select className="w-64" value={s.language} onChange={(e) => update({ language: e.target.value })}>
              {LANGUAGES.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </Select>
          </SettingRow>
          <SettingRow title="Whisper Mode" description="Boosts quiet speech (+12 dB AGC) so you can dictate softly in shared spaces.">
            <Toggle checked={s.whisperMode} onChange={(v) => update({ whisperMode: v })} />
          </SettingRow>
        </div>
      </Card>

      <Card>
        <CardHeader title="Behavior" icon={<SlidersHorizontal className="size-4" />} />
        <div>
          <SettingRow title="Audio feedback sounds" description="Soft chimes when recording starts, stops or is cancelled.">
            <Toggle checked={s.soundsEnabled} onChange={(v) => update({ soundsEnabled: v })} />
          </SettingRow>
          <SettingRow title="Show floating pill when idle" description="When off, the pill only appears while you dictate.">
            <Toggle checked={s.showPill} onChange={(v) => update({ showPill: v })} />
          </SettingRow>
          <SettingRow title="Restore clipboard after pasting" description="VoxFlow pastes via the clipboard, then puts your previous clipboard back.">
            <div className="flex items-center gap-3">
              {s.restoreClipboard && (
                <div className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    min={150}
                    max={3000}
                    step={50}
                    defaultValue={s.clipboardRestoreDelayMs}
                    onBlur={(e) => update({ clipboardRestoreDelayMs: Math.min(3000, Math.max(150, Number(e.target.value) || 450)) })}
                    className="w-20 text-right"
                  />
                  <span className="text-xs text-neutral-500">ms</span>
                </div>
              )}
              <Toggle checked={s.restoreClipboard} onChange={(v) => update({ restoreClipboard: v })} />
            </div>
          </SettingRow>
          <SettingRow title="Launch at login" description="Start VoxFlow hidden in the tray when you sign in.">
            <Toggle checked={s.launchAtLogin} onChange={(v) => update({ launchAtLogin: v })} />
          </SettingRow>
          <SettingRow title="Keep running in the tray when closed" description="Closing the window hides it; quit from the tray icon.">
            <div className="flex items-center gap-3">
              <Button size="sm" variant="ghost" onClick={() => vf().window.quit()}>
                Quit now
              </Button>
              <Toggle checked={s.closeToTray} onChange={(v) => update({ closeToTray: v })} />
            </div>
          </SettingRow>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Privacy & data"
          description="Audio never leaves your device with local models. History retention and clearing apply to this device. Synced copies remain in Supabase."
          icon={<ShieldCheck className="size-4" />}
        />
        <div>
          <SettingRow title="History retention" description="Older dictations are deleted automatically. Insights totals are kept.">
            <Select className="w-48" value={String(s.historyRetentionDays)} onChange={(e) => update({ historyRetentionDays: Number(e.target.value) })}>
              {RETENTION.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          </SettingRow>
          <SettingRow title="Clear history" description={`${data.history.length} dictations stored.${s.sync?.enabled ? ' Clearing also deletes them from your cloud sync and other devices.' : ''}`}>
            {confirmClear ? (
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => setConfirmClear(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  icon={<Trash2 className="size-3" />}
                  onClick={async () => {
                    await vf().data.clearHistory();
                    setConfirmClear(false);
                  }}
                >
                  Delete all
                </Button>
              </div>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => setConfirmClear(true)} disabled={!data.history.length}>
                Clear…
              </Button>
            )}
          </SettingRow>
          <SettingRow title="Reset insights" description="Zero the words, WPM and time-saved counters.">
            <Button size="sm" variant="secondary" onClick={() => vf().data.resetStats()}>
              Reset
            </Button>
          </SettingRow>
          <SettingRow title="API keys" description="Cloud keys are stored locally and only sent to the endpoint you configure.">
            <Badge tone="mint">
              <Lock className="size-2.5" /> Local only
            </Badge>
          </SettingRow>
        </div>
      </Card>
    </div>
  );
}
