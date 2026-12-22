import sys
from types import SimpleNamespace

import httpx
import numpy as np
import pytest

from voxflow_engine import asr, audio, net
from voxflow_engine.schema import ASR


@pytest.fixture(autouse=True)
def default_vad(monkeypatch):
    monkeypatch.delenv("VOXFLOW_SILERO_PATH", raising=False)


def test_energy_and_preroll():
    voice = np.full(4800, 0.02, dtype="f")
    gap = np.zeros(9600, dtype="f")
    rec = audio.prepare(np.concatenate([gap, voice, gap, voice, gap]))
    assert rec.duration_ms == 2400 and rec.speech_duration_ms == 600
    assert len(rec.samples) == 1620 * 16
    assert not rec.samples[:4800].any() and rec.samples[4800] > 0


@pytest.mark.parametrize("x", [np.zeros(0), np.zeros(16000), np.full(10000, 0.0001)])
def test_silence(x):
    with pytest.raises(ValueError):
        audio.prepare(x, True)


def test_gain():
    for amplitude, expected in [(0.01, 0.01 * 10**0.6), (0.05, 10 ** (-23 / 20)), (0.0, 0.0)]:
        x = np.full(4800, amplitude, dtype="f")
        assert np.allclose(audio.agc(x, np.full(10, amplitude)), expected)
    x = np.ones(4800)
    assert audio.agc(x, np.full(10, 0.01)).max() == pytest.approx(10 ** (-1 / 20))


def test_native_fallback(monkeypatch):
    class Stream:
        def __init__(self, **kwargs):
            if kwargs["samplerate"] == 16000:
                raise OSError()
            assert kwargs["channels"] == 1 and kwargs["dtype"] == "float32"
            self.callback = kwargs["callback"]

        def start(self):
            for _ in range(10):
                self.callback(
                    np.full((1440, 1), 0.02, dtype="f"),
                    1440,
                    None,
                    SimpleNamespace(input_overflow=False),
                )

        def close(self):
            pass

    mic = {"name": "mic", "max_input_channels": 1, "default_samplerate": 48000}
    sd = SimpleNamespace(
        PortAudioError=OSError,
        InputStream=Stream,
        query_devices=lambda *args: mic if args else [mic],
        default=SimpleNamespace(device=(0, 1)),
    )
    monkeypatch.setitem(sys.modules, "sounddevice", sd)
    assert audio.devices() == [{"id": 0, "name": "mic", "sample_rate": 48000, "is_default": True}]
    events = []
    recorder = audio.AudioRecorder(events.append)
    recorder.start()
    assert recorder.stop().duration_ms == 300
    assert len(events) == 10
    event = events[0]
    assert event["speech_detected"] and event["rms"] == pytest.approx(0.02)
    assert len(event["bands"]) == 7 and all(0 <= b <= 1 for b in event["bands"])


def test_silero(monkeypatch):
    class Session:
        def run(self, outputs, inputs):
            assert inputs["input"].shape == (1, 576)
            return np.array(0.9), inputs["state"]

    monkeypatch.setenv("VOXFLOW_SILERO_PATH", "silero.onnx")
    monkeypatch.setitem(
        sys.modules, "onnxruntime", SimpleNamespace(InferenceSession=lambda *a, **kw: Session())
    )
    assert audio.prepare(np.ones(2000, dtype="f")).speech_duration_ms == 125


@pytest.mark.parametrize(
    "name,cls",
    [("onnx_asr", asr.ParakeetOnnxBackend), ("faster_whisper", asr.FasterWhisperBackend)],
)
def test_optional_dependencies(name, cls, monkeypatch):
    monkeypatch.setitem(sys.modules, name, None)
    with pytest.raises(RuntimeError, match="Install"):
        cls("test", ".")


def test_cloud(monkeypatch):
    def mock_post(url, files, data, headers, timeout):
        assert url.endswith("/audio/transcriptions")
        assert headers["Authorization"] == "Bearer abc"
        assert files["file"][1].startswith(b"RIFF")
        assert data["language"] == "fr"
        return httpx.Response(200, json={"text": "Bonjour"}, request=httpx.Request("POST", url))

    monkeypatch.setattr(net, "post", mock_post)
    result = asr.CloudAsrBackend(ASR(cloud_api_key="abc")).transcribe(np.ones(3000), "fr")
    assert result.text == "Bonjour" and result.language == "fr"
