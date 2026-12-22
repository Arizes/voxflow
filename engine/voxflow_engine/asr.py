import io
import os
import wave
from dataclasses import dataclass
from time import perf_counter

import numpy as np

from . import net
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


def audio_chunks(samples, seconds=30):
    # Split long recordings near a quiet frame within the encoder's attention window.
    while len(samples) > RATE * seconds:
        start = RATE * (seconds - 5)
        window = samples[start : RATE * seconds].reshape(-1, 320)
        cut = start + int(np.argmin(np.mean(window**2, axis=1))) * 320 + 160
        yield samples[:cut]
        samples = samples[cut:]
    yield samples


class SherpaOnnxBackend:
    def __init__(self, model_id, path):
        try:
            from sherpa_onnx import OfflineRecognizer
        except (ImportError, OSError) as exc:
            raise RuntimeError("Install sherpa-onnx>=2.0.4 to use this model.") from exc
        self.model_id = model_id
        self.cohere = model_id.startswith("cohere-transcribe")
        self.qwen = model_id.startswith("qwen3-asr-")
        suffix = ".onnx" if self.cohere else ".int8.onnx"
        options = {
            "encoder": str(path / ("encoder" + suffix)),
            "decoder": str(path / ("decoder" + suffix)),
            "num_threads": 4,
            "provider": "cpu",
        }
        if self.qwen:
            self.model = OfflineRecognizer.from_qwen3_asr(
                **options,
                conv_frontend=str(path / "conv_frontend.onnx"),
                tokenizer=str(path / "tokenizer"),
            )
        elif self.cohere:
            self.model = OfflineRecognizer.from_cohere_transcribe(
                **options,
                tokens=str(path / "tokens.txt"),
                language="en",
                use_punct=True,
                use_itn=True,
            )
        elif model_id == "parakeet-ultra":
            self.model = OfflineRecognizer.from_transducer(
                **options,
                tokens=str(path / "tokens.txt"),
                joiner=str(path / "joiner.int8.onnx"),
                model_type="nemo_transducer",
            )
        else:
            raise ValueError(f"Unknown Sherpa model: {model_id}")

    def transcribe(self, samples, language="auto", hotwords=None):
        start = perf_counter()
        if self.cohere:
            # Cohere requires a language and has no automatic detection.
            language = "en" if language == "auto" else language.lower().split("-")[0]
            if language not in [
                "ar",
                "de",
                "el",
                "en",
                "es",
                "fr",
                "it",
                "ja",
                "ko",
                "nl",
                "pl",
                "pt",
                "vi",
                "zh",
            ]:
                raise ValueError(
                    f"Cohere Transcribe does not support language '{language}'."
                )
        prompt = ""
        if self.qwen and hotwords:
            words = (" ".join(word.replace(",", " ").split()) for word in hotwords)
            prompt = ",".join(dict.fromkeys(word for word in words if word))
        parts = []
        for chunk in audio_chunks(samples, seconds=15 if self.qwen else 30):
            stream = self.model.create_stream()
            if self.cohere or (self.qwen and language != "auto"):
                stream.set_option("language", language)
            if prompt:
                stream.set_option("hotwords", prompt)
            stream.accept_waveform(RATE, np.ascontiguousarray(chunk, dtype=np.float32))
            self.model.decode_stream(stream)
            parts.append(stream.result.text.strip())
        return ASRResult(
            " ".join(filter(None, parts)), language, elapsed(start), self.model_id
        )


class ParakeetOnnxBackend:
    def __init__(self, model_id, path):
        try:
            import onnx_asr
            import onnxruntime as ort
        except (ImportError, OSError) as exc:
            raise RuntimeError(
                "Install onnx-asr and onnxruntime to use Parakeet."
            ) from exc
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
        parts = [
            self.model.recognize(chunk, sample_rate=RATE)
            for chunk in audio_chunks(samples)
        ]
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
            str(path),
            compute_type="int8",
            device=os.getenv("VOXFLOW_WHISPER_DEVICE", "cpu"),
            cpu_threads=4,
            local_files_only=True,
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


MISSING_KEY = "Enter your API key in Models & Cloud Server to use remote transcription."


def wav_bytes(samples):
    audio = io.BytesIO()
    with wave.open(audio, "wb") as out:
        out.setparams((1, 2, RATE, 0, "NONE", ""))
        out.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
    return audio.getvalue()


def terms(hotwords, limit):
    unique = {}
    for word in hotwords or ():
        word = " ".join(word.split())
        if word and len(word) <= 200:
            unique.setdefault(word, None)
        if len(unique) == limit:
            break
    return list(unique)


class CloudAsrBackend:
    def __init__(self, config: ASR):
        self.config = config
        self.key = config.cloud_api_key.strip()
        if not self.key:
            raise ValueError(MISSING_KEY)

    def transcribe(self, samples, language="auto", hotwords=None):
        start = perf_counter()
        cfg = self.config
        fields = {"model": cfg.cloud_model}
        if language != "auto":
            fields["language"] = language
        prompt = []
        remaining = 200
        for term in terms(hotwords, 200):
            remaining -= len(term.split())
            if remaining < 0:
                break
            prompt.append(term)
        if prompt:
            fields["prompt"] = ", ".join(prompt)
        response = net.post(
            cfg.cloud_base_url.rstrip("/") + "/audio/transcriptions",
            files={"file": ("speech.wav", wav_bytes(samples), "audio/wav")},
            data=fields,
            headers={"Authorization": f"Bearer {self.key}"},
            timeout=60,
        )
        result = response.raise_for_status().json()
        return ASRResult(
            result["text"].strip(),
            result.get("language", language),
            elapsed(start),
            "cloud",
        )


def deepgram_base(url):
    base = url.strip().rstrip("/").removesuffix("/listen")
    if not base or base == ASR.model_fields["cloud_base_url"].default:
        return "https://api.deepgram.com/v1"
    return base if base.endswith("/v1") else base + "/v1"


class DeepgramAsrBackend(CloudAsrBackend):
    def transcribe(self, samples, language="auto", hotwords=None):
        start = perf_counter()
        cfg = self.config
        model = cfg.cloud_model.strip()
        if not model or model == ASR.model_fields["cloud_model"].default:
            model = "nova-3"
        params = {
            "model": model,
            "smart_format": "true",
            "punctuate": "true",
            # Other Deepgram models reject keyterm.
            "keyterm": terms(hotwords, 50) if model.startswith("nova-3") else [],
        }
        if language == "auto":
            params["detect_language"] = "true"
        else:
            params["language"] = language
        response = net.post(
            deepgram_base(cfg.cloud_base_url) + "/listen",
            headers={"Authorization": f"Token {self.key}", "Content-Type": "audio/wav"},
            params=params,
            content=wav_bytes(samples),
            timeout=60,
        )
        channel = response.raise_for_status().json()["results"]["channels"][0]
        return ASRResult(
            channel["alternatives"][0]["transcript"].strip(),
            channel.get("detected_language") or language,
            elapsed(start),
            "deepgram",
        )
