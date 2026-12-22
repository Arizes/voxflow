# VoxFlow Engine ↔ Desktop API Contract

Base URL: `http://127.0.0.1:18421` (configurable via `VOXFLOW_PORT` env var, default `18421`).

## 1. Health & Status
- `GET /health`
  - Response: `{ "status": "ok", "version": "0.1.0", "active_model": "parakeet-tdt-0.6b-v3", "model_loaded": false, "recording": false, "platform": "win32" }`

## 2. Audio Devices & Recording
- `GET /audio/devices`
  - Response: `{ "devices": [{ "id": 0, "name": "Microphone Array", "is_default": true, "sample_rate": 48000 }] }`
- `POST /recording/start`
  - Body: `{ "device_id": null, "whisper_mode": false, "mode": "dictation" | "command", "asr": {...}, "polishing": {...} }`
  - `asr` and `polishing` are optional and match `/recording/stop`. When present, the engine opens the provider connection (or loads the Ollama model) while the user speaks. No audio, text or API key is sent to the provider at this point.
  - Response: `{ "session_id": "uuid", "status": "recording" }`
- `POST /recording/cancel`
  - Body: `{ "session_id": "uuid" | null }`
  - Response: `{ "status": "cancelled" }`
- `POST /recording/stop`
  - Body:
    ```json
    {
      "session_id": "uuid",
      "language": "auto",
      "app_context": {
        "app_name": "Code.exe",
        "window_title": "index.ts - Visual Studio Code",
        "category": "code" | "email" | "work_messaging" | "personal_messaging" | "ai_terminal" | "other",
        "style": "formal" | "casual" | "very_casual" | "excited" | "code" | "raw",
        "selected_text": "",
        "text_before_cursor": "",
        "text_after_cursor": ""
      },
      "dictionary": [{ "word": "VoxFlow", "misheard_as": ["box flow", "fox flow"] }],
      "snippets": [{ "trigger": "my calendar", "expansion": "https://cal.com/example" }],
      "polishing": {
        "enabled": true,
        "provider": "deterministic" | "ollama" | "openai_compatible",
        "base_url": "http://127.0.0.1:11434",
        "api_key": "",
        "model": "qwen3:1.7b",
        "timeout_ms": 1500
      },
      "asr": {
        "backend": "parakeet-v3" | "parakeet-v2" | "whisper-turbo" | "whisper-small" | "cloud",
        "cloud_base_url": "https://api.groq.com/openai/v1",
        "cloud_api_key": "",
        "cloud_model": "whisper-large-v3-turbo"
      },
      "mode": "dictation" | "command"
    }
    ```
  - Response:
    ```json
    {
      "session_id": "uuid",
      "raw_text": "um book monday actually make that tuesday",
      "polished_text": "Book Tuesday.",
      "language": "en",
      "duration_ms": 2400,
      "speech_duration_ms": 1950,
      "asr_latency_ms": 410,
      "polish_latency_ms": 12,
      "polishing_applied": true,
      "polishing_provider_used": "deterministic",
      "fallback_reason": null,
      "fixes_count": 2,
      "words_count": 2,
      "wpm": 62,
      "press_enter": false
    }
    ```

## 3. Direct Text Polishing & Command Transform (Playground / Transforms)
- `POST /polish`
  - Body: `{ "raw_text": "...", "app_context": {...}, "dictionary": [...], "snippets": [...], "polishing": {...}, "mode": "dictation" | "command", "instruction": "" }`
  - Response: `{ "raw_text": "...", "polished_text": "...", "polishing_applied": true, "polishing_provider_used": "...", "fallback_reason": null, "fixes_count": 2, "polish_latency_ms": 8, "press_enter": false }`

## 4. Models Management
- `GET /models`
  - Response:
    ```json
    {
      "models": [
        {
          "id": "parakeet-v3",
          "name": "NVIDIA Parakeet TDT 0.6B v3 (INT8 ONNX)",
          "backend": "onnx-asr",
          "languages": "25 European languages + English",
          "size_mb": 666,
          "license": "CC BY 4.0",
          "recommended": true,
          "installed": false,
          "downloading": false,
          "download_progress": 0.0,
          "description": "Fastest & most accurate local CPU/GPU model (~411 ms for 3s audio on CPU)."
        }
      ]
    }
    ```
- `POST /models/{model_id}/download`
  - Starts background download of model pack, returns `{ "status": "downloading", "model_id": "..." }`
- `POST /models/{model_id}/load`
  - Loads & warms model in memory, returns `{ "status": "loaded", "model_id": "...", "load_time_ms": 3400 }`
- `DELETE /models/{model_id}`
  - Removes local cached model files, returns `{ "status": "deleted", "model_id": "..." }`

## 5. Live Audio Level & Events WebSocket
- `WS /ws/events`
  - Server emits JSON messages:
    - `{ "type": "audio_level", "rms": 0.042, "peak": 0.18, "bands": [0.1, 0.3, 0.5, 0.4, 0.2, 0.15, 0.08], "speech_detected": true }` (30–60 Hz while recording)
    - `{ "type": "state", "state": "idle" | "recording" | "transcribing" | "polishing" | "done" | "error", "message": "" }`
    - `{ "type": "download_progress", "model_id": "parakeet-v3", "progress": 0.45, "status": "downloading" | "installed" | "error", "error": null }`
