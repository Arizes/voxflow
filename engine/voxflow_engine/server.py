import asyncio
import json
import os
import re
import secrets
import sys
from contextlib import asynccontextmanager
from threading import Lock
from time import perf_counter
from uuid import uuid4

import httpx
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.datastructures import Headers, UploadFile

from . import __version__, audio, net
from .asr import (
    MISSING_KEY,
    ASRResult,
    CloudAsrBackend,
    wav_bytes,
    DeepgramAsrBackend,
    deepgram_base,
    elapsed,
)
from .models import CATALOG, ModelManager
from .polishing import polish
from .polishing import warm as warm_polisher
from .schema import Cancel, CloudTest, PolishRequest, Start, Stop

ORIGIN = r"https?://(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?"


class Events:
    def __init__(self):
        self.clients = {}
        self.lock = Lock()

    @staticmethod
    def enqueue(queue, event):
        if queue.full():
            # A slow client may miss a meter frame, but never a state change.
            if event["type"] == "audio_level":
                return
            queue.get_nowait()
        queue.put_nowait(event)

    def emit(self, event):
        with self.lock:
            for queue, loop in self.clients.items():
                if not loop.is_closed():
                    loop.call_soon_threadsafe(self.enqueue, queue, event)

    def state(self, state, message=""):
        self.emit({"type": "state", "state": state, "message": message})

    async def connect(self, socket: WebSocket):
        origin = socket.headers.get("origin")
        if origin and not re.fullmatch(ORIGIN, origin):
            await socket.close(code=1008)
            return
        queue = asyncio.Queue(64)
        with self.lock:
            self.clients[queue] = asyncio.get_running_loop()
        tasks = set()
        try:
            await socket.accept()
            receive = asyncio.create_task(socket.receive())
            send = asyncio.create_task(queue.get())
            tasks = {receive, send}
            while True:
                done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                if receive in done:
                    if receive.result()["type"] == "websocket.disconnect":
                        break
                    tasks.remove(receive)
                    receive = asyncio.create_task(socket.receive())
                    tasks.add(receive)
                if send in done:
                    await socket.send_json(send.result())
                    tasks.remove(send)
                    send = asyncio.create_task(queue.get())
                    tasks.add(send)
        except (WebSocketDisconnect, asyncio.CancelledError):
            pass
        finally:
            with self.lock:
                self.clients.pop(queue, None)
            for task in tasks:
                task.cancel()
            try:
                await asyncio.gather(*tasks, return_exceptions=True)
            except asyncio.CancelledError:
                pass


events = Events()
models = ModelManager(events.emit)


class Session:
    recorder = None
    id = None
    mode = "dictation"
    busy = False

    def check(self, session_id):
        if not self.recorder or (session_id is not None and session_id != self.id):
            raise HTTPException(409, "No matching recording session.")


session = Session()


@asynccontextmanager
async def lifespan(app):
    yield
    if session.recorder:
        session.recorder.cancel()
        session.recorder = None
    await net.close()


class BearerAuth:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        token = os.getenv("VOXFLOW_API_TOKEN", "").strip()
        if token and scope["type"] in ("http", "websocket"):
            scheme, _, value = (
                Headers(scope=scope).get("authorization", "").partition(" ")
            )
            if scheme.lower() != "bearer" or not secrets.compare_digest(
                value.encode(), token.encode()
            ):
                if scope["type"] == "websocket":
                    await send({"type": "websocket.close", "code": 1008})
                    return
                response = JSONResponse(
                    {"detail": "Invalid or missing server token."},
                    401,
                    headers={"WWW-Authenticate": "Bearer"},
                )
                return await response(scope, receive, send)
        await self.app(scope, receive, send)


app = FastAPI(title="VoxFlow", version=__version__, lifespan=lifespan)
app.add_middleware(BearerAuth)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=ORIGIN,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Content-Type", "Authorization", "X-VoxFlow-Metadata"],
)
app.websocket("/ws/events")(events.connect)


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "version": __version__,
        "active_model": models.active,
        "model_loaded": models.backend is not None,
        "recording": session.recorder is not None,
        "platform": sys.platform,
    }


@app.get("/audio/devices")
def devices():
    return {"devices": audio.devices()}


@app.get("/models")
def catalog():
    return {"models": models.list()}


def manage(key, action):
    if key not in CATALOG:
        raise HTTPException(404, "Unknown model.")
    try:
        return action(key)
    except RuntimeError as exc:
        raise HTTPException(409, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            500, "Model operation failed. Check the model files and runtime."
        ) from exc


@app.post("/models/{model_id}/download")
def download(model_id: str):
    manage(model_id, models.download)
    return {"status": "downloading", "model_id": model_id}


@app.post("/models/{model_id}/load")
def load(model_id: str):
    return {
        "status": "loaded",
        "model_id": model_id,
        "load_time_ms": manage(model_id, models.load),
    }


@app.delete("/models/{model_id}")
def delete(model_id: str):
    manage(model_id, models.delete)
    return {"status": "deleted", "model_id": model_id}


@app.post("/polish")
async def direct(req: PolishRequest):
    return await polish(req)


background = set()


def warm_asr(cfg):
    base = cfg.cloud_base_url.strip().rstrip("/")
    if cfg.backend == "remote_voxflow":
        # Also wakes a scaled-to-zero server, which can take a while.
        net.warm(base + "/health", timeout=90)
    elif cfg.backend == "deepgram":
        net.warm(deepgram_base(base) + "/projects")
    elif cfg.backend == "cloud":
        net.warm(base + "/models")


def prewarm(req):
    jobs = []
    if req.asr:
        jobs.append(asyncio.to_thread(warm_asr, req.asr))
    if req.polishing:
        jobs.append(warm_polisher(req.polishing))
    for job in jobs:
        task = asyncio.create_task(job)
        background.add(task)
        task.add_done_callback(background.discard)


@app.post("/recording/start")
async def start(req: Start):
    if session.busy or session.recorder:
        raise HTTPException(409, "A recording is already in progress.")
    session.busy = True
    try:
        recorder = audio.AudioRecorder(events.emit)
        await asyncio.to_thread(recorder.start, req.device_id, req.whisper_mode)
        session.recorder, session.mode, session.id = recorder, req.mode, str(uuid4())
        events.state("recording")
        prewarm(req)
        return {"session_id": session.id, "status": "recording"}
    except Exception as exc:
        message = "Could not open the microphone. Check the device and microphone permissions."
        events.state("error", message)
        raise HTTPException(503, message) from exc
    finally:
        session.busy = False


@app.post("/recording/cancel")
async def cancel(req: Cancel):
    session.check(req.session_id)
    recorder, session.recorder = session.recorder, None
    session.busy = True
    try:
        await asyncio.to_thread(recorder.cancel)
        events.state("idle")
        return {"status": "cancelled"}
    finally:
        session.busy = False


@app.post("/cloud/test")
def test_connection(req: CloudTest):
    key = req.api_key.strip()
    if not key and (
        req.provider in ("groq", "deepgram", "openai")
        or (req.kind == "asr" and req.provider == "openai_compatible")
    ):
        return {
            "ok": False,
            "error": MISSING_KEY if req.kind == "asr" else "Enter your API key.",
        }
    base = req.base_url.strip().rstrip("/") or {
        "groq": "https://api.groq.com/openai/v1",
        "openai": "https://api.openai.com/v1",
        "ollama": "http://127.0.0.1:11434",
    }.get(req.provider, "")
    if req.provider == "remote_voxflow":
        url = base + "/health"
    elif req.provider == "deepgram":
        url = deepgram_base(base) + "/projects"
    elif req.provider == "ollama":
        url = base.removesuffix("/api") + "/api/tags"
    else:
        url = base + "/models"
    scheme = "Token" if req.provider == "deepgram" else "Bearer"
    headers = {"Authorization": f"{scheme} {key}"} if key else {}
    start = perf_counter()
    try:
        response = httpx.get(url, headers=headers, timeout=8)
        if not response.is_success:
            return {
                "ok": False,
                "error": f"Provider returned HTTP {response.status_code}. Check the URL and API key.",
            }
        if req.provider == "remote_voxflow" and (
            not isinstance(response.json(), dict) or not response.json().get("active_model")
        ):
            return {"ok": False, "error": "Expected a VoxFlow server with an active speech model."}
        if not isinstance(response.json(), (dict, list)):
            raise TypeError
    except (httpx.HTTPError, httpx.InvalidURL, ValueError, TypeError):
        return {
            "ok": False,
            "error": "Could not reach the provider API. Check the base URL and connection.",
        }
    return {
        "ok": True,
        "latency_ms": elapsed(start),
        "message": "Connected successfully",
    }


def transcribe(req, samples):
    hotwords = [entry.word for entry in req.dictionary] or None
    if req.asr.backend == "remote_voxflow":
        start = perf_counter()
        base = req.asr.cloud_base_url.strip().rstrip("/")
        token = req.asr.cloud_api_key.strip()
        response = net.post(
            base + "/transcribe/audio",
            headers={"Authorization": f"Bearer {token}"} if token else {},
            files={"file": ("speech.wav", wav_bytes(samples), "audio/wav")},
            data={"metadata": json.dumps({"language": req.language, "polishing": {"enabled": False}})},
            timeout=90,
        )
        result = response.raise_for_status().json()
        return ASRResult(result["raw_text"], result.get("language", req.language), elapsed(start), "remote_voxflow")
    remote = {"cloud": CloudAsrBackend, "deepgram": DeepgramAsrBackend}
    if req.asr.backend in remote:
        return remote[req.asr.backend](req.asr).transcribe(
            samples, req.language, hotwords=hotwords
        )
    key = req.asr.backend if "backend" in req.asr.model_fields_set else models.active
    if not models.installed(key):
        raise HTTPException(
            400,
            "No speech model ready. Either switch to Cloud Server (Groq Free / Deepgram $200 Free) or download a local model in the Models tab.",
        )
    return models.transcribe(key, samples, req.language, hotwords=hotwords)


# Fits the longest desktop recording: 20 minutes of 16 kHz mono 16-bit audio.
MAX_UPLOAD = 40 * 1024 * 1024


@app.post("/transcribe/audio")
async def upload(request: Request):
    content_type = request.headers.get("content-type", "").split(";")[0].lower()
    metadata = request.headers.get(
        "x-voxflow-metadata", request.query_params.get("metadata", "{}")
    )
    if content_type == "multipart/form-data":
        async with request.form(max_files=2, max_fields=8) as form:
            file = form.get("file") or form.get("audio")
            if not isinstance(file, UploadFile):
                raise HTTPException(400, "Upload a WAV file as file or audio.")
            data = await file.read(MAX_UPLOAD + 1)
            metadata = form.get("metadata", metadata)
            if isinstance(metadata, UploadFile):
                metadata = await metadata.read(1024 * 1024)
    else:
        data = bytearray()
        async for chunk in request.stream():
            data.extend(chunk)
            if len(data) > MAX_UPLOAD:
                break
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "WAV files must be at most 40 MiB.")
    try:

        options = json.loads(metadata)
        if not isinstance(options, dict):
            raise TypeError
        options.setdefault("session_id", str(uuid4()))
        req = Stop.model_validate(options)
        if req.asr.backend == "remote_voxflow":
            raise ValueError("Server forwarding requires local capture.")
    except (ValueError, TypeError) as exc:
        raise HTTPException(400, "Invalid transcription metadata.") from exc
    try:
        recording = await asyncio.to_thread(audio.decode_wav, data)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return await finish(req, recording, "dictation")


@app.post("/recording/stop")
async def stop(req: Stop):
    session.check(req.session_id)
    recorder, session.recorder = session.recorder, None
    session.busy = True
    try:
        events.state("transcribing")
        recording = await asyncio.to_thread(recorder.stop)
        return await finish(req, recording, session.mode)
    except (ValueError, RuntimeError) as exc:
        events.state("error", str(exc))
        raise HTTPException(
            422 if isinstance(exc, ValueError) else 503, str(exc)
        ) from exc
    except HTTPException:
        raise
    except Exception as exc:
        message = "Could not finish recording. Check the microphone."
        events.state("error", message)
        raise HTTPException(502, message) from exc
    finally:
        session.busy = False


async def finish(req, recording, default_mode):
    try:
        result = await asyncio.to_thread(transcribe, req, recording.samples)
        if not result.text.strip():
            raise ValueError("No speech recognized.")
        events.state("polishing")
        options = req.model_dump(exclude={"session_id", "asr", "language"})
        if "mode" not in req.model_fields_set:
            options["mode"] = default_mode
        response = await polish(PolishRequest(raw_text=result.text, **options))
        spoken = (
            result.text if options["mode"] == "command" else response["polished_text"]
        )
        words = len(re.findall(r"\b[\w’']+\b", re.sub(r"(?m)^\d+\. ", "", spoken)))
        speech = recording.speech_duration_ms
        response.update(
            session_id=req.session_id,
            language=result.language,
            duration_ms=recording.duration_ms,
            speech_duration_ms=speech,
            asr_latency_ms=result.latency_ms,
            words_count=words,
            wpm=round(words * 60000 / max(1, speech)),
        )
        events.state("done")
        return response
    except HTTPException as exc:
        events.state("error", exc.detail)
        raise
    except (ValueError, RuntimeError) as exc:
        events.state("error", str(exc))
        raise HTTPException(
            422 if isinstance(exc, ValueError) else 503, str(exc)
        ) from exc
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        message = net.describe(exc)
        events.state("error", message)
        raise HTTPException(502, message) from exc
    except Exception as exc:
        message = "Transcription failed. Check the ASR model or provider settings."
        events.state("error", message)
        raise HTTPException(502, message) from exc
