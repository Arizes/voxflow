import hashlib
import sys
from types import SimpleNamespace
from typing import get_args
from unittest.mock import Mock, call

import numpy as np
import pytest

from voxflow_engine import models
from voxflow_engine.asr import SherpaOnnxBackend
from voxflow_engine.schema import ASR

SHERPA = {
    "parakeet-ultra": "from_transducer",
    "cohere-transcribe-nano": "from_cohere_transcribe",
    "cohere-transcribe": "from_cohere_transcribe",
    "qwen3-asr-0.6b": "from_qwen3_asr",
    "qwen3-asr-1.7b": "from_qwen3_asr",
}


def test_catalog():
    local = {*SHERPA, "parakeet-v2", "parakeet-v3", "whisper-small", "whisper-turbo"}
    assert models.CATALOG.keys() == models.REPOS.keys() == models.FILES.keys() == local
    assert set(get_args(ASR.model_fields["backend"].annotation)) == local | {"cloud", "deepgram", "remote_voxflow"}
    assert models.ModelManager(None).active == ASR().backend == "parakeet-ultra"
    assert {k for k, v in models.CATALOG.items() if v["backend"] == "sherpa-onnx"} == SHERPA.keys()


@pytest.mark.parametrize(("key", "loader"), SHERPA.items())
def test_sherpa(tmp_path, monkeypatch, key, loader):
    recognizer = Mock()
    monkeypatch.setitem(sys.modules, "sherpa_onnx", SimpleNamespace(OfflineRecognizer=recognizer))
    backend = SherpaOnnxBackend(key, tmp_path)
    factory = getattr(recognizer, loader)
    kwargs = factory.call_args.kwargs
    assert kwargs["provider"] == "cpu" and kwargs["num_threads"] == 4
    for name in ("encoder", "decoder", "joiner", "tokens", "conv_frontend"):
        if name in kwargs:
            assert kwargs[name] in [str(tmp_path / file) for file in models.FILES[key]]
    first, second = Mock(), Mock()
    first.result.text = second.result.text = " Hello "
    model = factory.return_value
    model.create_stream.side_effect = [first, second]
    samples = np.ones(16000, dtype=np.float32)
    result = backend.transcribe(samples, hotwords=[" VoxFlow ", "New York", "", "VoxFlow"])
    assert result.text == "Hello" and result.backend == key
    first.accept_waveform.assert_called_once_with(16000, samples)
    model.decode_stream.assert_called_once_with(first)
    backend.transcribe(samples, "fr")
    factory.assert_called_once()
    if key.startswith("qwen3-"):
        assert kwargs["tokenizer"] == str(tmp_path / "tokenizer")
        first.set_option.assert_called_once_with("hotwords", "VoxFlow,New York")
        second.set_option.assert_called_once_with("language", "fr")
    elif key.startswith("cohere-"):
        assert kwargs["use_punct"] and kwargs["use_itn"]
        assert kwargs["language"] == result.language == "en"
        first.set_option.assert_called_once_with("language", "en")
        second.set_option.assert_called_once_with("language", "fr")
        with pytest.raises(ValueError, match="does not support"):
            backend.transcribe(samples, "invalid")
    else:
        assert kwargs["model_type"] == "nemo_transducer"
        first.set_option.assert_not_called()
        second.set_option.assert_not_called()


@pytest.mark.parametrize("corrupt", [False, True])
def test_nested_download(tmp_path, monkeypatch, corrupt):
    key = "qwen3-asr-1.7b"
    target = "tokenizer/vocab.json"
    data = b"fixture"
    sha = hashlib.sha256(data).hexdigest()
    blob = hashlib.sha1(b"blob 7\0" + data).hexdigest()
    files = [
        SimpleNamespace(
            rfilename=name,
            size=len(data),
            blob_id=blob,
            lfs=SimpleNamespace(sha256=sha) if name.endswith(".data") else None,
        )
        for name in models.FILES[key]
    ]
    api = Mock()
    api.model_info.return_value = SimpleNamespace(sha="abc", siblings=files)
    monkeypatch.setattr("huggingface_hub.HfApi", lambda: api)

    def download(repo, name, revision, local_dir, tqdm_class):
        assert repo == models.REPOS[key] and revision == "abc"
        file = local_dir / name
        file.write_bytes(b"invalid" if corrupt and name == target else data)
        return file

    monkeypatch.setattr("huggingface_hub.hf_hub_download", download)
    manager = models.ModelManager(None)
    manager.root = tmp_path
    path = manager.path(key)
    progress = Mock()
    if corrupt:
        with pytest.raises(ValueError, match=target):
            models.fetch(key, path, progress)
        assert not (path / target).exists()
    else:
        models.fetch(key, path, progress)
        assert call(0.999) in progress.call_args_list
    assert manager.installed(key) is not corrupt
