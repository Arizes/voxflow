import sys
import threading

import numpy as np
import pytest
from fastapi.testclient import TestClient

from voxflow_engine import audio, models, server
from voxflow_engine.asr import ASRResult


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(server.models, "root", tmp_path)
    monkeypatch.setattr(server.models, "backend", None)
    monkeypatch.setattr(server.models, "active", "parakeet-v3")
    with TestClient(server.app) as http:
        yield http


def test_endpoints(client, monkeypatch):
    assert client.get("/health").json() == {
        "status": "ok",
        "platform": sys.platform,
        "version": "0.1.0",
        "active_model": "parakeet-v3",
        "model_loaded": False,
        "recording": False,
    }
    catalog = client.get("/models").json()["models"]
    assert len(catalog) == 4 and catalog[0]["recommended"]
    assert not any(m["installed"] for m in catalog)
    assert client.post("/models/unknown/download").status_code == 404
    assert client.post("/models/whisper-small/load").status_code == 409
    assert client.delete("/models/unknown").status_code == 404
    assert client.post("/polish", json={"raw_text": "um hello"}).json()["polished_text"] == "Hello."
    monkeypatch.setitem(sys.modules, "sounddevice", None)
    assert client.get("/audio/devices").json() == {"devices": []}
    assert client.post("/recording/start", json={}).status_code == 503
    assert not client.get("/health").json()["recording"]
    res = client.options(
        "/polish",
        headers={"origin": "http://localhost:5173", "access-control-request-method": "POST"},
    )
    assert res.headers["access-control-allow-origin"] == "http://localhost:5173"


def test_sessions(client, monkeypatch):
    monkeypatch.setattr(audio.AudioRecorder, "start", lambda *args: None)
    monkeypatch.setattr(
        audio.AudioRecorder, "stop", lambda self: audio.Recording(np.ones(100), 2400, 1950)
    )
    monkeypatch.setattr(
        server,
        "transcribe",
        lambda *args: ASRResult("um book monday actually make that tuesday", "en", 410, "mock"),
    )
    with client.websocket_connect("/ws/events") as ws:
        sid = client.post("/recording/start", json={}).json()["session_id"]
        assert ws.receive_json()["state"] == "recording"
        assert client.get("/health").json()["recording"]
        assert client.post("/recording/start", json={}).status_code == 409
        assert client.post("/recording/stop", json={"session_id": "other"}).status_code == 409
        assert client.post("/recording/cancel", json={"session_id": "other"}).status_code == 409
        result = client.post("/recording/stop", json={"session_id": sid}).json()
        assert [ws.receive_json()["state"] for _ in range(3)] == [
            "transcribing",
            "polishing",
            "done",
        ]
        assert result["polished_text"] == "Book Tuesday."
        assert result["fixes_count"] == 2
        assert result["words_count"] == 2 and result["wpm"] == 62
        assert result["asr_latency_ms"] == 410 and result["duration_ms"] == 2400
        assert result["speech_duration_ms"] == 1950 and result["session_id"] == sid
        assert client.post("/recording/start", json={}).status_code == 200
        assert (
            client.post("/recording/cancel", json={"session_id": None}).json()["status"]
            == "cancelled"
        )
        assert [ws.receive_json()["state"] for _ in range(2)] == ["recording", "idle"]


def test_silence_releases_session(client, monkeypatch):
    monkeypatch.setattr(audio.AudioRecorder, "start", lambda *args: None)
    sid = client.post("/recording/start", json={}).json()["session_id"]
    assert client.post("/recording/stop", json={"session_id": sid}).status_code == 422
    assert not client.get("/health").json()["recording"]


def test_download_load_delete(client, monkeypatch):
    key = "parakeet-v3"
    path = "/models/" + key
    ready = threading.Event()
    calls = []

    def fetch(key, folder, report):
        assert ready.wait(5)
        for name in models.FILES[key]:
            (folder / name).write_bytes(b"fixture")
        report(0.9)

    class Fake:
        def __init__(self, *args):
            calls.append(args)

        def transcribe(self, samples, language):
            assert len(samples) == 16000

    monkeypatch.setattr(models, "fetch", fetch)
    monkeypatch.setattr(models, "ParakeetOnnxBackend", Fake)
    with client.websocket_connect("/ws/events") as ws:
        assert client.post(path + "/download").json()["status"] == "downloading"
        assert ws.receive_json()["progress"] == 0
        assert client.delete(path).status_code == 409
        ready.set()
        event = ws.receive_json()
        if event["status"] == "downloading":
            event = ws.receive_json()
        assert event["status"] == "installed" and event["progress"] == 1
        assert client.get("/models").json()["models"][0]["installed"]
        assert client.post(path + "/load").json()["status"] == "loaded"
        assert client.post(path + "/load").json()["load_time_ms"] == 0
        assert len(calls) == 1 and client.get("/health").json()["model_loaded"]
        assert client.delete(path).json()["status"] == "deleted"
        assert not client.get("/health").json()["model_loaded"]
        assert not server.models.path(key).exists()


def test_failed_download(client, monkeypatch):
    def fail(*args):
        raise OSError()

    monkeypatch.setattr(models, "fetch", fail)
    with client.websocket_connect("/ws/events") as ws:
        client.post("/models/parakeet-v2/download")
        assert ws.receive_json()["status"] == "downloading"
        assert ws.receive_json()["status"] == "error"
        assert not server.models.installed("parakeet-v2")
