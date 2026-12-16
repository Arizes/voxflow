# VoxFlow Mobile

VoxFlow dictation for **iOS, Android and the mobile web**, built with Expo (SDK 58) + React Native + TypeScript. It uses the same matte-dark / forest-teal / mint look as VoxFlow Desktop, and every service it needs has a free tier.

- **Dictate**: hold to talk, or tap once to lock hands-free. A live 7-bar mint waveform and a timer run while you record. Pick a style (Formal, Casual, Very Casual, Excited, Code, Raw). Results show raw vs polished text, the polished text is editable, and you get Undo AI Edit, Copy and Share.
- **Insights**: WPM semicircle gauge, streak, activity heatmap, words dictated, fixes, and recent history (synced with Desktop).
- **Dictionary** and **Snippets**: add, edit and delete entries. They sync with your Google account.
- **Settings & Sync**: Google sign-in through your own free Supabase project, one-tap provider presets, API keys, model picker, and Test Connection.

## Quick start

```bash
cd mobile
npm install
npx expo start          # scan the QR code with Expo Go (iOS / Android)
npx expo start --web    # mobile web / PWA in the browser (http://localhost:8081)
npx tsc --noEmit        # typecheck
```

1. Install **Expo Go** from the App Store or Play Store. Put your phone and computer on the same Wi-Fi (or run `npx expo start --tunnel`).
2. In the app, open **Settings**, tap **Groq Free All-in-One**, and paste a free key from <https://console.groq.com/keys>.
3. Go to **Dictate**. Hold the button and speak, or tap it once for hands-free and tap again to stop.

## Transcription providers

| Preset | Speech-to-text | Polishing | Cost |
| --- | --- | --- | --- |
| **Groq Free All-in-One** (recommended) | `POST https://api.groq.com/openai/v1/audio/transcriptions` · `whisper-large-v3-turbo` (dictionary words passed as `prompt`) | `POST …/chat/completions` · `llama-3.1-8b-instant` / `llama-3.3-70b-versatile` | free tier |
| **Deepgram Nova-3** | `POST https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true` with dictionary words as `keyterm` params | any polisher below | $200 free credit |
| **OpenAI** | `/v1/audio/transcriptions` · `gpt-transcribe` (or `gpt-4o-transcribe`, `whisper-1`) | `gpt-4.1-mini` | paid |
| **Custom** | any OpenAI-compatible `/audio/transcriptions` base URL | any OpenAI-compatible `/chat/completions` | — |
| **Self-Hosted VoxFlow Server** | `POST <serverUrl>/transcribe/audio` (multipart `file` + `metadata`, optional `Authorization: Bearer <VOXFLOW_API_TOKEN>`) | done by your server | free |

**How polishing works** (`src/lib/polishing.ts`, a port of `engine/voxflow_engine/polishing.py`):

1. Protection. Quotes, URLs, emails, paths, numbers, snippet triggers and dictionary aliases become placeholders, so nothing can alter them. Snippets match the longest trigger first.
2. Deterministic cleanup. Removes fillers (`um`, `uh`) and stutters, applies backtracking (`actually make that`, `scratch that`), spoken punctuation (`new line`, `comma`), ordinal lists, and style rules. This works instantly and offline, and it is the fallback whenever the LLM is unavailable.
3. Optional LLM copyedit. Uses VoxFlow's strict non-chatbot prompt. The result is kept only if it passes the desktop's verification gates: no chatbot replies, protected text unchanged, negations and qualifiers preserved, length ratio within bounds, no added greetings, content similarity of at least 0.68, and the same layout.

**Self-hosted server notes.** The engine decodes **WAV**. iOS records 16 kHz 16-bit PCM WAV natively. The web build re-encodes the browser recording to WAV before uploading. Android's recorder cannot produce WAV, so on Android use Groq, Deepgram, OpenAI or a custom provider. If you configure an LLM polisher, its settings are forwarded **only to your server**.

## Free Google account sync (Supabase)

Everything is stored locally first in AsyncStorage, so the app works fully offline and without an account. Sync is optional:

1. Create a free project at <https://supabase.com>.
2. In **SQL Editor**, run [`supabase/schema.sql`](supabase/schema.sql). It creates `voxflow_dictionary`, `voxflow_snippets`, `voxflow_history`, `voxflow_preferences` and `voxflow_daily_stats`, each with row-level security limited to the owner's rows. If the repo already has a shared schema for Desktop, use that one; the tables and columns are the same.
3. Under **Authentication → Providers → Google**, enable Google with an OAuth client from Google Cloud Console.
4. Under **Authentication → URL Configuration → Redirect URLs**, add the URL shown in the app's Settings:
   - Expo Go: `exp://<your-lan-ip>:8081/--/auth-callback`
   - Dev or production build: `voxflow://auth-callback`
   - Web: `http://localhost:8081` (or wherever you host it)
5. In **Settings**, paste the project URL and the **anon** key, then tap **Continue with Google**.

How sync behaves:

- Dictionary, snippets and preferences: last writer wins on `updated_at`, and deletes are kept as `deleted` tombstones.
- History: append-only, upserted by `id`.
- Daily stats: merged with a field-wise max.
- Auto-sync runs 2 s after each dictation or edit. **Sync Now** forces a sync.
- **API keys, server tokens and the Supabase credentials never leave the device.**

## Project layout

```
mobile/
├─ src/app/                 Expo Router routes (bottom tabs) → thin wrappers around screens
├─ src/screens/             DictateScreen, InsightsScreen, DictionaryScreen, SnippetsScreen, SettingsScreen
├─ src/components/          ui.tsx (cards, pills, buttons), Waveform.tsx, Charts.tsx (gauge, heatmap)
├─ src/lib/transcription.ts expo-audio recording options + Groq / Deepgram / OpenAI / custom / server clients
├─ src/lib/polishing.ts     deterministic polisher + verified LLM pass
├─ src/lib/supabaseSync.ts  Supabase client, Google OAuth, bidirectional merge
├─ src/lib/store.tsx        offline-first state (AsyncStorage) + auto-sync
└─ supabase/schema.sql      tables + RLS
```

> Audio capture uses **`expo-audio`**. It replaced `expo-av`'s `Audio.Recording`, which has been removed from current Expo SDKs. Metering drives the waveform. Where a browser doesn't report metering, the waveform falls back to a gentle synthetic animation.

## System keyboard (native builds)

Expo Go runs VoxFlow as an app. To dictate inside *other* apps you need a native keyboard target, which requires a custom development build:

- **iOS Keyboard Extension**: add a keyboard extension target through a config plugin (for example `@bacons/apple-targets`), enable *RequestsOpenAccess* for network access, and share keys and settings through an App Group.
- **Android IME**: add an `InputMethodService` through a config plugin, declared in the manifest with `android.permission.BIND_INPUT_METHOD`.
- Build with EAS (no Xcode or Android Studio needed locally):

```bash
npx eas-cli@latest build --profile development --platform ios     # or android
```

Never create or edit `ios/` or `android/` by hand. They are generated from `app.json` and config plugins (Continuous Native Generation).
