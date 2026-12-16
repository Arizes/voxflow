# VoxFlow

**Open-source, local-first AI voice dictation — Wispr Flow-grade accuracy, fluidity, and grammar without the cloud lock-in.**

VoxFlow turns natural spoken speech into clean, publication-ready text in any desktop app (IDEs, browsers, Slack, Discord, email clients, terminals). It runs **100% locally by default** using state-of-the-art open-source speech models (**NVIDIA Parakeet TDT 0.6B v3 INT8 ONNX**, **Parakeet v2**, and **OpenAI Whisper Large-v3-Turbo**) paired with a **3-stage verification-gated grammar & polishing pipeline**.

---

## Why VoxFlow?

| Capability | Wispr Flow | VoxFlow (Open-Source) |
|---|---|---|
| **Offline / Local-First** | Cloud-only | 100% local by default (optional Cloud BYOK) |
| **Speech-to-Text Engine** | Proprietary Canto | **NVIDIA Parakeet TDT v3/v2** (ONNX INT8, ~411 ms for 3s on CPU) + **Whisper Large-v3-Turbo** (99+ langs) |
| **Filler & Stutter Removal** | Cloud Llama | Built-in zero-latency deterministic engine + optional local LLM (Qwen3 / Llama / Gemma) |
| **Self-Correction / Backtrack** | Yes | Yes (*"Book Monday, actually make that Tuesday"* → *"Book Tuesday"*, while preserving *"I actually liked it"*) |
| **Hallucination / Chatbot Guard** | Proprietary | **Strict Verification Gates** (never answers dictated questions, never drops numbers/URLs/negations, instant fallback) |
| **App-Aware Styles** | Yes | Yes (`Formal`, `Casual`, `Very Casual`, `Excited`, `Code`, `Raw`) |
| **Personal Dictionary & Snippets** | Yes | Yes (mishearing aliases, longest-match voice snippets, CSV import/export) |
| **Command Mode (Voice Edit)** | Yes | Yes (rewrite selected text or draft at cursor) |
| **Whisper Mode (Quiet Speech)** | Implicit | Built-in AGC (-23 dBFS target, +12 dB max boost, peak limiter) |
| **Floating Dictation Pill** | Yes | Non-focusable, always-on-top, click-through glass pill with 60fps RMS waveform |
| **Pricing & License** | $15/mo | **Free & Open Source (MIT)** |

---

## Architecture

```
VoxFlow Desktop (Electron + React 19 + TypeScript + Tailwind)
 ├── Floating Dictation Pill (non-focusable, transparent, always-on-top, live RMS waveform)
 ├── Hub Dashboard (Insights, History + Raw/Polished Diff, Dictionary, Snippets, Styles, Playground, Models, Settings)
 ├── Global Hotkeys (Hold-to-Talk, Double-Tap Hands-Free, Esc Cancel, Command Mode, Paste Last Transcript)
 ├── Active Window & App Category Detector (Windows / macOS)
 └── Clipboard-Safe Text Injector (saves & restores clipboard, per-app paste chords)
          │
          │ HTTP + WebSocket (127.0.0.1:18421)
          ▼
VoxFlow AI Engine (Python 3.11+ / FastAPI)
 ├── Audio Capture (sounddevice 16 kHz ring buffer + 300ms pre-roll + live 7-band RMS stream)
 ├── Whisper Mode AGC + VAD Silence Trimming
 ├── ASR Backends: onnx-asr (Parakeet TDT v3/v2 INT8) · faster-whisper (Whisper Large-v3-Turbo) · Cloud BYOK
 ├── 3-Stage Verification-Gated Polishing Pipeline (Deterministic + Ollama / OpenAI-compatible LLM)
 └── Model Pack Manager (one-click Hugging Face downloads with progress tracking)
```

For the full deep-dive research into Wispr Flow's internals, 2025–2026 open-source ASR benchmarks, and polishing verification gates, see [`docs/RESEARCH_AND_ARCHITECTURE.md`](docs/RESEARCH_AND_ARCHITECTURE.md).

---

## Quick Start

### Prerequisites
- **Node.js 20+** and **npm**
- **Python 3.11+** (tested on Python 3.13 on Windows 11)

### 1. Set up the Python AI Engine
```bash
cd engine
python -m venv .venv

# Windows (PowerShell)
.\.venv\Scripts\Activate.ps1
# macOS / Linux
source .venv/bin/activate

pip install -r requirements.txt

# Optional: install local ASR backends (recommended)
pip install onnx-asr onnxruntime faster-whisper
```

Start the AI engine (or let the Electron app spawn it automatically):
```bash
python main.py
```

### 2. Set up and run the Desktop App
```bash
cd app
npm install
npm run dev
```

### 3. Download Your First Local Model
1. Open the **Models & AI Engine** tab in VoxFlow.
2. Click **Download** on **NVIDIA Parakeet TDT 0.6B v3 (INT8 ONNX)** (~666 MB, recommended default for fast, accurate English + 25 European languages) or **Whisper Large-v3-Turbo** (99+ languages).
3. Click **Load** — you're ready to dictate anywhere on your computer!

---

## Optional LLM Polishing Setup

VoxFlow's built-in **Deterministic Engine** works 100% offline with zero extra setup (handling fillers, stutters, self-corrections, spoken punctuation, lists, dictionary aliases, snippets, and app styles).

For even richer contextual grammar polishing and Command Mode rewrites, enable an optional LLM in **Models & AI Engine**:
- **Local via [Ollama](https://ollama.com)**: `ollama pull qwen3:1.7b` (or `qwen3:4b`, `llama3.2:3b`, `gemma3:4b`) → select **Ollama** (`http://127.0.0.1:11434`).
- **Cloud BYOK (Optional, Off by Default)**: Select **OpenAI-Compatible** and point to Groq, Cerebras, OpenRouter, or OpenAI.

Every LLM response passes through VoxFlow's **Verification Gates** (blocking chatbot answers, prompt injection execution, dropped numbers/URLs/negations, and latency timeouts) with instant fallback to the deterministic baseline.

---

## Running Tests

```bash
# Python AI Engine & Polishing Verification Suite
cd engine
.\.venv\Scripts\pytest.exe -v

# Desktop App Typecheck & Production Build
cd app
npm run typecheck
npm run build
```

---

## License

VoxFlow source code is released under the [MIT License](LICENSE). Downloaded model weights remain subject to their respective upstream licenses (e.g., CC BY 4.0 for NVIDIA Parakeet, MIT for OpenAI Whisper, Apache 2.0 for Qwen3 / Cohere Transcribe).
