import hashlib
import os
import shutil
from pathlib import Path
from threading import RLock, Thread
from time import monotonic, perf_counter

import numpy as np
from huggingface_hub import HfApi, hf_hub_download
from tqdm.auto import tqdm

from .asr import FasterWhisperBackend, ParakeetOnnxBackend, elapsed

CATALOG = {}
REPOS = {}
for version, size, languages in [
    ("v3", 666, "25 European languages + English"),
    ("v2", 653, "English"),
]:
    key = "parakeet-" + version
    CATALOG[key] = {
        "id": key,
        "name": f"NVIDIA Parakeet TDT 0.6B {version} (INT8 ONNX)",
        "backend": "onnx-asr",
        "languages": languages,
        "size_mb": size,
        "license": "CC BY 4.0",
        "recommended": version == "v3",
        "description": "Local CPU transcription with punctuation and capitalization.",
    }
    REPOS[key] = f"istupakov/parakeet-tdt-0.6b-{version}-onnx"

for key, name, size, repo in [
    ("whisper-turbo", "Large-v3-Turbo", 1620, "mobiuslabsgmbh/faster-whisper-large-v3-turbo"),
    ("whisper-small", "Small", 484, "Systran/faster-whisper-small"),
]:
    CATALOG[key] = {
        "id": key,
        "name": "OpenAI Whisper " + name,
        "backend": "faster-whisper",
        "languages": "99+ languages",
        "size_mb": size,
        "license": "MIT",
        "recommended": False,
        "description": "Multilingual transcription with CTranslate2 on CPU.",
    }
    REPOS[key] = repo

PARAKEET = (
    "config.json",
    "decoder_joint-model.int8.onnx",
    "encoder-model.int8.onnx",
    "nemo128.onnx",
    "vocab.txt",
)
WHISPER = ("config.json", "model.bin", "tokenizer.json")
FILES = {
    key: PARAKEET
    if key.startswith("parakeet")
    else WHISPER
    + (
        ("preprocessor_config.json", "vocabulary.json")
        if key == "whisper-turbo"
        else ("vocabulary.txt",)
    )
    for key in CATALOG
}


def fetch(key, path, progress):
    repo = REPOS[key]
    info = HfApi().model_info(repo, files_metadata=True)
    files = {f.rfilename: f for f in info.siblings}
    total = sum(files[name].size for name in FILES[key])
    done = 0

    class Progress(tqdm):
        def update(self, n=1):
            super().update(n)
            progress(min(0.999, (done + self.n) / total))

    for name in FILES[key]:
        meta = files[name]
        file = Path(
            hf_hub_download(repo, name, revision=info.sha, local_dir=path, tqdm_class=Progress)
        )
        with file.open("rb") as stream:
            if meta.lfs:
                valid = hashlib.file_digest(stream, "sha256").hexdigest() == meta.lfs.sha256
            else:
                digest = hashlib.sha1(f"blob {meta.size}\0".encode())
                digest.update(stream.read())
                valid = digest.hexdigest() == meta.blob_id
        if not valid:
            file.unlink()
            raise ValueError(f"Checksum mismatch for {name}. Retry the download.")
        done += meta.size
        progress(min(0.999, done / total))


class ModelManager:
    def __init__(self, emit):
        self.root = Path(os.getenv("VOXFLOW_MODELS_DIR", Path.home() / ".voxflow/models"))
        self.emit = emit
        self.lock = RLock()
        self.inference = RLock()
        self.progress = {}
        self.active = "parakeet-v3"
        self.backend = None

    def path(self, key):
        if key not in CATALOG:
            raise KeyError(key)
        return self.root / key

    def installed(self, key):
        path = self.path(key)
        return not (path / ".partial").exists() and all(
            (path / name).is_file() and (path / name).stat().st_size for name in FILES[key]
        )

    def list(self):
        with self.lock:
            result = []
            for key, item in CATALOG.items():
                ready = self.installed(key)
                result.append(
                    dict(
                        item,
                        installed=ready,
                        downloading=key in self.progress,
                        download_progress=self.progress.get(key, float(ready)),
                    )
                )
            return result

    def download(self, key):
        with self.lock:
            path = self.path(key)
            if key in self.progress:
                return
            if self.installed(key):
                self.event(key, 1, "installed")
                return
            self.progress[key] = 0.0
            Thread(target=self._download, args=(key, path), daemon=True).start()

    def event(self, key, progress, status, error=None):
        self.emit(
            {
                "type": "download_progress",
                "model_id": key,
                "progress": progress,
                "status": status,
                "error": error,
            }
        )

    def _download(self, key, path):
        last = 0.0

        def report(value):
            nonlocal last
            with self.lock:
                if monotonic() - last >= 0.1:
                    last = monotonic()
                    self.progress[key] = value
                    self.event(key, value, "downloading")

        try:
            report(0.0)
            path.mkdir(parents=True, exist_ok=True)
            marker = path / ".partial"
            marker.touch()
            fetch(key, path, report)
            marker.unlink()
        except Exception as exc:  # noqa: BLE001 - Every worker failure must clear the download flag.
            with self.lock:
                self.progress.pop(key)
                self.event(
                    key,
                    0.0,
                    "error",
                    f"Download failed ({type(exc).__name__}). Check connectivity and disk space.",
                )
        else:
            with self.lock:
                self.progress.pop(key)
                self.event(key, 1.0, "installed")

    def load(self, key):
        start = perf_counter()
        with self.inference:
            with self.lock:
                if key in self.progress or not self.installed(key):
                    raise RuntimeError("Download the model before loading it.")
                if self.backend is not None and self.active == key:
                    return 0
            cls = ParakeetOnnxBackend if key.startswith("parakeet") else FasterWhisperBackend
            backend = cls(key, self.path(key))
            backend.transcribe(np.zeros(16000, dtype="f"), "en")
            with self.lock:
                self.active, self.backend = key, backend
        return elapsed(start)

    def transcribe(self, key, samples, language):
        with self.inference:
            self.load(key)
            return self.backend.transcribe(samples, language)

    def delete(self, key):
        with self.inference, self.lock:
            path = self.path(key)
            if key in self.progress:
                raise RuntimeError("Wait for the download to finish.")
            if self.active == key:
                self.backend = None
            if path.exists():
                shutil.rmtree(path)
