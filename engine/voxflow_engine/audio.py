import itertools
import os
import sys
from collections import deque
from dataclasses import dataclass
from queue import Full, Queue
from threading import Thread

import numpy as np

RATE = 16000
FRAME = 480
THRESHOLD = 0.002
MAX_SECONDS = 1200
MAX_FRAMES = MAX_SECONDS * RATE // FRAME


def devices():
    try:
        import sounddevice as sd

        default = sd.default.device[0]
        return [
            {
                "id": i,
                "name": d["name"],
                "is_default": i == default,
                "sample_rate": int(d["default_samplerate"]),
            }
            for i, d in enumerate(sd.query_devices())
            if d["max_input_channels"]
        ]
    except (ImportError, OSError, RuntimeError, ValueError):
        return []


def resample(samples, rate):
    if rate == RATE or not len(samples):
        return samples
    count = round(len(samples) * RATE / rate)
    return np.interp(
        np.arange(count) * rate / RATE, np.arange(len(samples)), samples
    ).astype("f")


def levels(x):
    rms = float(np.sqrt(np.mean(x * x)))
    spectrum = np.abs(np.fft.rfft(x * np.hanning(len(x)))) / len(x)
    edges = np.searchsorted(
        np.fft.rfftfreq(len(x), 1 / RATE), [0, 125, 250, 500, 1000, 2000, 4000, 8001]
    )
    bands = [
        min(1.0, float(np.sqrt(np.linalg.norm(spectrum[a:b]) * 12)))
        for a, b in itertools.pairwise(edges)
    ]
    return {
        "type": "audio_level",
        "rms": rms,
        "peak": float(np.max(np.abs(x))),
        "bands": bands,
        "speech_detected": rms >= THRESHOLD,
    }


def agc(x, rms):
    target = 10 ** (-23 / 20)
    limit = 10 ** (-1 / 20)
    gain = np.ones_like(rms)
    active = rms >= THRESHOLD
    gain[active] = np.minimum(10 ** (12 / 20), target / rms[active])
    gain = np.convolve(np.pad(gain, 2, mode="edge"), np.ones(5) / 5, mode="valid")
    output = np.empty_like(x, dtype="f")
    centers = np.arange(len(gain)) * FRAME + FRAME / 2
    for start in range(0, len(x), RATE * 30):
        chunk = x[start : start + RATE * 30]
        envelope = np.interp(np.arange(start, start + len(chunk)), centers, gain)
        output[start : start + len(chunk)] = np.clip(chunk * envelope, -limit, limit)
    return output


def silero_mask(x, path):
    import onnxruntime as ort

    session = ort.InferenceSession(path, providers=["CPUExecutionProvider"])
    state = np.zeros((2, 1, 128), dtype="f")
    padded = np.pad(x, (64, -len(x) % 512))
    mask = []
    for i in range(0, len(x), 512):
        score, state = session.run(
            None,
            {
                "input": padded[None, i : i + 576],
                "state": state,
                "sr": np.array(RATE, dtype="int64"),
            },
        )
        mask.append(score.item() >= 0.5)
    return np.array(mask)


@dataclass
class Recording:
    samples: np.ndarray
    duration_ms: int
    speech_duration_ms: int


def prepare(x, whisper_mode=False):
    if not len(x):
        raise ValueError("No audio recorded.")
    rms = np.sqrt(
        np.mean(np.pad(x, (0, -len(x) % FRAME)).reshape(-1, FRAME) ** 2, axis=1)
    )
    if whisper_mode:
        x = agc(x, rms)
    path = os.getenv("VOXFLOW_SILERO_PATH")
    if path:
        mask, step = silero_mask(x, path), 512
    else:
        mask, step = rms >= THRESHOLD, FRAME
    indices = np.flatnonzero(mask)
    speech = np.minimum(step, len(x) - indices * step).sum()
    if speech < RATE * 0.09:
        raise ValueError("No speech detected.")
    start = max(0, indices[0] * step - int(RATE * 0.3))
    end = (indices[-1] + 1) * step + int(RATE * 0.12)
    return Recording(x[start:end], round(len(x) / 16), round(int(speech) / 16))


class AudioRecorder:
    def __init__(self, emit):
        self.emit = emit
        self.queue = Queue(maxsize=100)
        self.blocks = []
        self.preroll = deque(maxlen=10)
        self.frames = 0
        self.use_silero = bool(os.getenv("VOXFLOW_SILERO_PATH"))
        self.error = None
        self.stream = None
        self.whisper_mode = False

    def _callback(self, data, frames, timing, status):
        if status.input_overflow:
            self.error = "Microphone input overflow."
        try:
            self.queue.put_nowait(data[:, 0].copy())
        except Full:
            self.error = "Audio processing fell behind."

    def _process(self):
        while (block := self.queue.get()) is not None:
            if self.frames >= MAX_FRAMES:
                self.error = "Recording exceeded 20 minutes."
                continue
            try:
                x = resample(block, self.rate)
                self.frames += 1
                event = levels(x)
                if self.blocks or event["speech_detected"] or self.use_silero:
                    if self.preroll:
                        self.blocks.extend(self.preroll)
                        self.preroll.clear()
                    self.blocks.append(x)
                else:
                    self.preroll.append(x)
                self.emit(event)
            except (ValueError, RuntimeError, ArithmeticError, OSError):
                self.error = "Could not process microphone input."

    def start(self, device_id=None, whisper_mode=False):
        import sounddevice as sd

        self.whisper_mode = whisper_mode
        options = {
            "device": device_id,
            "channels": 1,
            "dtype": "float32",
            "callback": self._callback,
        }
        self.rate = RATE
        try:
            self.stream = sd.InputStream(**options, samplerate=RATE, blocksize=FRAME)
        except sd.PortAudioError:
            self.rate = int(sd.query_devices(device_id, "input")["default_samplerate"])
            self.stream = sd.InputStream(
                **options, samplerate=self.rate, blocksize=round(self.rate * 0.03)
            )
        self.worker = Thread(target=self._process, daemon=True)
        self.worker.start()
        try:
            self.stream.start()
        except Exception:
            self.cancel()
            raise

    def cancel(self):
        if self.stream is not None:
            try:
                self.stream.close()
            finally:
                self.stream = None
                self.queue.put(None)
                self.worker.join()

    def stop(self):
        self.cancel()
        if not self.blocks:
            if self.error:
                raise RuntimeError(self.error)
            raise ValueError("No speech detected.")
        if self.error:
            # A dropped buffer or the length limit must not discard everything already said.
            print(f"Recording kept despite: {self.error}", file=sys.stderr, flush=True)
        result = prepare(np.concatenate(self.blocks), self.whisper_mode)
        result.duration_ms = self.frames * 30
        return result


def decode_wav(data):
    import io
    import wave

    try:
        with wave.open(io.BytesIO(data), "rb") as wav:
            channels, rate, frames = (
                wav.getnchannels(),
                wav.getframerate(),
                wav.getnframes(),
            )
            if (
                wav.getsampwidth() != 2
                or channels not in (1, 2)
                or not 8000 <= rate <= 96000
                or frames > rate * MAX_SECONDS
            ):
                raise ValueError(
                    "Use a mono or stereo 16-bit PCM WAV, 8-96 kHz, up to 20 minutes."
                )
            pcm = wav.readframes(frames)
            if len(pcm) != frames * channels * 2:
                raise ValueError("Incomplete WAV file.")
    except (wave.Error, EOFError) as exc:
        raise ValueError("Invalid WAV file.") from exc
    samples = np.frombuffer(pcm, dtype="<i2").astype("f") / 32768
    if channels == 2:
        samples = samples.reshape(-1, 2).mean(axis=1)
    return prepare(resample(samples, rate))
