import os
from pathlib import Path

import modal

app = modal.App("voxflow")
volume = modal.Volume.from_name("voxflow-models", create_if_missing=True)
gpu = os.getenv("VOXFLOW_GPU") or None
engine = Path(__file__).resolve().parents[1] / "engine"
image = (
    modal.Image.from_registry(
        "nvidia/cuda:12.6.3-cudnn-runtime-ubuntu22.04", add_python="3.12"
    )
    if gpu
    else modal.Image.debian_slim(python_version="3.12")
)
image = (
    image.apt_install("libgomp1", "libportaudio2")
    .add_local_file(engine / "pyproject.toml", "/opt/engine/pyproject.toml", copy=True)
    .add_local_dir(
        engine / "voxflow_engine",
        "/opt/engine/voxflow_engine",
        ignore=["**/__pycache__/**", "**/*.pyc"],
        copy=True,
    )
    .run_commands("pip install '/opt/engine[asr]'")
    .env(
        {
            "VOXFLOW_MODELS_DIR": "/models",
            "VOXFLOW_WHISPER_DEVICE": "cuda" if gpu else "cpu",
        }
    )
)


@app.function(image=image, volumes={"/models": volume}, timeout=3600)
def cache_model(model: str):
    from voxflow_engine.models import fetch
    from voxflow_engine.server import models

    volume.reload()
    if not models.installed(model):
        path = models.path(model)
        path.mkdir(parents=True, exist_ok=True)
        marker = path / ".partial"
        marker.touch()
        fetch(model, path, lambda progress: None)
        marker.unlink()
        volume.commit()


@app.function(
    image=image,
    gpu=gpu,
    volumes={"/models": volume},
    secrets=[modal.Secret.from_name("voxflow", required_keys=["VOXFLOW_API_TOKEN"])],
    timeout=600,
    max_containers=1,
)
@modal.asgi_app()
def serve():
    from voxflow_engine.server import app as api

    if not os.environ["VOXFLOW_API_TOKEN"].strip():
        raise RuntimeError("Set a nonempty VOXFLOW_API_TOKEN in the voxflow secret.")
    return api
