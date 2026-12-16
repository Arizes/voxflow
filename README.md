# VoxFlow

**Open-source, $0/month AI voice dictation across Desktop & Mobile — Wispr Flow-grade accuracy, fluidity, and grammar with your choice of fast Cloud Servers or 100% Local Models.**

VoxFlow turns natural spoken speech into clean, publication-ready text in any desktop app (IDEs, browsers, Slack, Discord, email, terminals) and on mobile (iOS, Android, Web), with optional **free Google Account Sync** so your Personal Dictionary, Voice Snippets, Styles, History, and Streak stay synced everywhere.

---

## Choose How You Run It ($0/month Options)

### Option A: Fast Cloud / Server Mode (Like Wispr Flow — Zero Local Model Downloads!)
1. **Groq (Recommended Free All-in-One)**: One free API key (no credit card: 100 dictations/day free, or $0.04/hr paid) powers **both** `whisper-large-v3-turbo` (~200 ms) **and** `llama-3.1-8b-instant` grammar polishing (~150 ms).
2. **Deepgram Nova-3 ($200 Free Credit)**: **$200 free credit with no expiration & no card** (~660+ hours of free dictation!) + **native Personal Dictionary `keyterm` biasing** inside the speech model.
3. **Self-Hosted Open-Source GPU Server**: Deploy `engine/` via [`deploy/Dockerfile`](deploy/Dockerfile) or [`deploy/modal_app.py`](deploy/modal_app.py) (Modal gives **$30/month free GPU credits**) and connect Desktop & Mobile to your Remote Server URL.
4. **OpenAI (`gpt-transcribe`)** or any OpenAI-compatible endpoint.

### Option B: 100% Offline Local Open-Source Models (2026 SOTA Lineup)
Download any model in one click inside **Models & Cloud Server**:
- **Moondream Parakeet Ultra 0.6B (INT8 ONNX, `sherpa-onnx`)** — *Recommended CPU default!* Beats Parakeet TDT v3 on English (5.80% WER) & 25 European languages (9.55% FLEURS-25) at ~400 ms on CPU.
- **Cohere Transcribe 2.0 Nano (518 MB) & 2.1B (Apache 2.0, `sherpa-onnx`)** — Top-tier Open ASR Leaderboard accuracy (~5.4% EN WER) with built-in punctuation & ITN.
- **Alibaba Qwen3-ASR 0.6B & 1.7B (Apache 2.0, `sherpa-onnx`)** — 30+ languages, dialects & code-switching (3.35% FLEURS EN) + **native Personal Dictionary `hotwords` biasing**.
- **NVIDIA Parakeet TDT 0.6B v3 & v2** (`onnx-asr` INT8)
- **OpenAI Whisper Large-v3-Turbo & Small** (`faster-whisper` CTranslate2 INT8 — 99+ languages)

---

## Key Features

- **Wispr-Grade Grammar & Fluency Polishing**: 3-stage verification-gated pipeline removes fillers (`um`, `uh`, stutters), resolves mid-sentence self-corrections (*"Book Monday, actually make that Tuesday"* → *"Book Tuesday"*, while preserving *"I actually liked it"*), formats spoken lists/punctuation, expands longest-match **Voice Snippets**, applies **Personal Dictionary** terms, adapts tone per app (`Formal`, `Casual`, `Very Casual`, `Excited`, `Code`, `Raw`), and strictly blocks chatbot answers or hallucinations with instant fallback.
- **Desktop App (`app/` — Electron + React + TypeScript)**:
  - Non-focusable, click-through **Floating Dictation Pill** with live 60fps mint RMS waveform.
  - Global Hold-to-Talk, Double-Tap Hands-Free, `Esc` Cancel, Command Mode (rewrite selected text), and Paste Last Transcript.
  - Active app/category detection & clipboard-safe text injection.
  - Matte charcoal, deep forest-teal & mint Bento Insights Dashboard (17-week streak heatmap, WPM arc gauge, die-cut stickers, Raw vs Polished diff, Undo AI Edit).
- **Mobile App (`mobile/` — Expo React Native for iOS, Android & Mobile Web)**:
  - Hold-to-talk & hands-free dictation calling Groq, Deepgram, OpenAI, or your Remote VoxFlow Server directly.
  - Matching dark-mode aesthetic, one-tap Copy & Share, synced Dictionary, Snippets, History, and Insights.
- **Free Google Account Sync (`supabase/schema.sql`)**:
  - Uses **Supabase Free Tier** Google OAuth + Row-Level Security to sync Dictionary, Snippets, History, Styles, and Daily Stats across Desktop & Mobile. API keys remain strictly local on-device.

---

## Repository Structure

```
voxflow/
├── app/         # Electron + React + TypeScript Desktop App (Windows/macOS/Linux)
├── engine/      # Python FastAPI + WebSocket AI Engine (9 local ASR models + Groq/Deepgram/OpenAI + Polisher)
├── mobile/      # Expo / React Native Mobile App (iOS, Android & Mobile Web)
├── deploy/      # Self-hosting templates (Dockerfile, docker-compose.yml, Modal $30/mo free GPU app)
├── supabase/    # Free Google Account Sync SQL schema + 5-minute OAuth setup guide
└── docs/        # Deep research into Wispr Flow & 2026 open-source ASR/LLM benchmarks + API contract
```

---

## Quick Start

### 1. Desktop App (Windows / macOS / Linux)
```bash
# 1. Set up Python audio/AI engine
cd engine
python -m venv .venv
.\.venv\Scripts\Activate.ps1        # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
pip install sherpa-onnx onnx-asr onnxruntime faster-whisper

# 2. Launch Desktop App (or build Windows .exe installer)
cd ../app
npm install
npm run dev          # Development mode
npm run package:win  # Builds Windows VoxFlow.exe & VoxFlow Setup installer
```
Open **Models & Cloud Server** → pick **Groq Free All-in-One** (or **Deepgram Nova-3**) and paste your free key, **or** download **Moondream Parakeet Ultra** for 100% offline local dictation.

### 2. Mobile App (iOS, Android & Mobile Web)
```bash
cd mobile
npm install
npx expo start        # Scan QR code with Expo Go on iOS/Android
npx expo start --web  # Or launch instantly in browser
```

### 3. Free Google Account Sync (Desktop ↔ Mobile)
Follow the 5-minute guide in [`supabase/README.md`](supabase/README.md) to run [`supabase/schema.sql`](supabase/schema.sql) in a free Supabase project, enable Google Auth, and sign in on both Desktop and Mobile.

---

## Running Tests

```bash
# Python Engine & Polishing Verification Suite (113 tests)
cd engine && .\.venv\Scripts\pytest.exe -v

# Desktop App Typecheck & Production Build
cd app && npm run typecheck && npm run build

# Mobile App Typecheck
cd mobile && npx tsc --noEmit
```

---

## License

VoxFlow source code is released under the [MIT License](LICENSE). Model weights remain subject to their respective upstream open licenses (CC BY 4.0, Apache 2.0, MIT).
