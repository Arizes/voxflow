import io
import wave
from dataclasses import dataclass
from time import perf_counter

import httpx
import numpy as np

from .audio import RATE
from .schema import ASR


@dataclass(frozen=True)
class ASRResult:
    text: str
    language: str
    latency_ms: int
    backend: str


def elapsed(start):
    return round((perf_counter() - start) * 1000)


class ParakeetOnnxBackend:
    def __init__(self, model_id, path):
        try:
            import onnx_asr
            import onnxruntime as ort
        except (ImportError, OSError) as exc:
            raise RuntimeError("Install onnx-asr and onnxruntime to use Parakeet.") from exc
        self.model_id = model_id
        options = ort.SessionOptions()
        options.intra_op_num_threads = 4
        self.model = onnx_asr.load_model(
            "nemo-parakeet-tdt-0.6b-" + model_id.split("-")[-1],
            path=path,
            quantization="int8",
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )

    def transcribe(self, samples, language="auto"):
        start = perf_counter()
        # Long recordings exceed the encoder's attention budget. Split near quiet frames.
        parts = []
        while len(samples) > RATE * 30:
            window = samples[RATE * 25 : RATE * 30].reshape(-1, 320)
            cut = RATE * 25 + int(np.argmin(np.mean(window**2, axis=1))) * 320 + 160
            parts.append(self.model.recognize(samples[:cut], sample_rate=RATE))
            samples = samples[cut:]
        parts.append(self.model.recognize(samples, sample_rate=RATE))
        lang = "en" if self.model_id == "parakeet-v2" else language
        return ASRResult(" ".join(parts).strip(), lang, elapsed(start), self.model_id)


class FasterWhisperBackend:
    def __init__(self, model_id, path):
        try:
            from faster_whisper import WhisperModel
        except (ImportError, OSError) as exc:
            raise RuntimeError("Install faster-whisper to use Whisper.") from exc
        self.model_id = model_id
        self.model = WhisperModel(
            str(path), compute_type="int8", device="cpu", cpu_threads=4, local_files_only=True
        )

    def transcribe(self, samples, language="auto"):
        start = perf_counter()
        segments, info = self.model.transcribe(
            samples,
            language=None if language == "auto" else language,
            beam_size=1,
            condition_on_previous_text=False,
            task="transcribe",
        )
        text = " ".join(s.text.strip() for s in segments).strip()
        return ASRResult(text, info.language, elapsed(start), self.model_id)


class CloudAsrBackend:
    def __init__(self, config: ASR):
        self.config = config

    def transcribe(self, samples, language="auto"):
        start = perf_counter()
        audio = io.BytesIO()
        with wave.open(audio, "wb") as out:
            out.setparams((1, 2, RATE, 0, "NONE", ""))
            out.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
        cfg = self.config
        fields = {"model": cfg.cloud_model}
        if language != "auto":
            fields["language"] = language
        headers = {"Authorization": f"Bearer {cfg.cloud_api_key}"} if cfg.cloud_api_key else {}
        response = httpx.post(
            cfg.cloud_base_url.rstrip("/") + "/audio/transcriptions",
            files={"file": ("speech.wav", audio.getvalue(), "audio/wav")},
            data=fields,
            headers=headers,
            timeout=60,
        )
        result = response.raise_for_status().json()
        return ASRResult(
            result["text"].strip(), result.get("language", language), elapsed(start), "cloud"
        )
