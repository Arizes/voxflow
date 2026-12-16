import asyncio
import re
import sys
from contextlib import asynccontextmanager
from threading import Lock
from uuid import uuid4

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from . import __version__, audio
from .asr import CloudAsrBackend
from .models import CATALOG, ModelManager
from .polishing import polish
from .schema import Cancel, PolishRequest, Start, Stop

ORIGIN = r"https?://(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?"


class Events:
    def __init__(self):
        self.clients = {}
        self.lock = Lock()

    @staticmethod
    def enqueue(queue, event):
        if queue.full():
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
        if origin and origin != "null" and not re.fullmatch(ORIGIN, origin):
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


app = FastAPI(title="VoxFlow", version=__version__, lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=ORIGIN,
    allow_origins=["null"],
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Content-Type"],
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
    return {"status": "loaded", "model_id": model_id, "load_time_ms": manage(model_id, models.load)}


@app.delete("/models/{model_id}")
def delete(model_id: str):
    manage(model_id, models.delete)
    return {"status": "deleted", "model_id": model_id}


@app.post("/polish")
async def direct(req: PolishRequest):
    return await polish(req)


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


def transcribe(req, samples):
    if req.asr.backend == "cloud":
        return CloudAsrBackend(req.asr).transcribe(samples, req.language)
    key = req.asr.backend if "backend" in req.asr.model_fields_set else models.active
    return models.transcribe(key, samples, req.language)


@app.post("/recording/stop")
async def stop(req: Stop):
    session.check(req.session_id)
    recorder, session.recorder = session.recorder, None
    session.busy = True
    try:
        events.state("transcribing")
        recording = await asyncio.to_thread(recorder.stop)
        result = await asyncio.to_thread(transcribe, req, recording.samples)
        if not result.text.strip():
            raise ValueError("No speech recognized.")
        events.state("polishing")
        options = req.model_dump(exclude={"session_id", "asr", "language"})
        if "mode" not in req.model_fields_set:
            options["mode"] = session.mode
        response = await polish(PolishRequest(raw_text=result.text, **options))
        spoken = result.text if options["mode"] == "command" else response["polished_text"]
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
    except (ValueError, RuntimeError) as exc:
        events.state("error", str(exc))
        raise HTTPException(422 if isinstance(exc, ValueError) else 503, str(exc)) from exc
    except Exception as exc:
        message = "Transcription failed. Check the ASR model or provider settings."
        events.state("error", message)
        raise HTTPException(502, message) from exc
    finally:
        session.busy = False
