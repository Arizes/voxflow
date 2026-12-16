import json

import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from voxflow_engine import asr, server
from voxflow_engine.schema import ASR


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.delenv("VOXFLOW_API_TOKEN", raising=False)
    monkeypatch.setattr(server.models, "root", tmp_path)
    with TestClient(server.app) as client:
        yield client


@pytest.mark.parametrize("language", ["auto", "fr"])
def test_deepgram(monkeypatch, language):
    words = ["New York", *map(str, range(60))]

    def post(url, headers, content, params, timeout):
        assert url == "https://api.deepgram.com/v1/listen"
        assert headers == {"Authorization": "Token abc", "Content-Type": "audio/wav"}
        assert content.startswith(b"RIFF")
        assert httpx.QueryParams(params).get_list("keyterm") == words[:50]
        assert params["smart_format"] == params["punctuate"] == "true"
        assert params["model"] == "nova-3"
        if language == "auto":
            assert params["detect_language"] == "true" and "language" not in params
        else:
            assert params["language"] == language and "detect_language" not in params
        channel = {"alternatives": [{"transcript": " Bonjour "}]}
        if language == "auto":
            channel["detected_language"] = "fr"
        return httpx.Response(
            200,
            json={"results": {"channels": [channel]}},
            request=httpx.Request("POST", url),
        )

    monkeypatch.setattr(httpx, "post", post)
    backend = asr.DeepgramAsrBackend(ASR(backend="deepgram", cloud_api_key="abc"))
    result = backend.transcribe(np.ones(4000), language, words)
    assert (result.text, result.language, result.backend) == (
        "Bonjour",
        "fr",
        "deepgram",
    )


@pytest.mark.parametrize("backend", [asr.DeepgramAsrBackend, asr.CloudAsrBackend])
def test_empty_key(backend):
    with pytest.raises(ValueError, match="Enter your API key"):
        backend(ASR(cloud_api_key=" ")).transcribe(np.ones(100))


@pytest.mark.parametrize(
    "provider,path,auth",
    [
        ("groq", "/openai/v1/models", "Bearer abc"),
        ("ollama", "/api/tags", "Bearer abc"),
        ("deepgram", "/v1/projects", "Token abc"),
        ("openai", "/v1/models", "Bearer abc"),
    ],
)
def test_connection(client, monkeypatch, provider, path, auth):
    def get(url, headers, timeout):
        assert url.endswith(path)
        assert headers["Authorization"] == auth
        return httpx.Response(200, json={})

    monkeypatch.setattr(httpx, "get", get)
    body = {"provider": provider, "kind": "asr", "api_key": "abc"}
    result = client.post("/cloud/test", json=body).json()
    assert result["ok"] and result["latency_ms"] >= 0
    monkeypatch.setattr(httpx, "get", lambda *a, **kw: httpx.Response(401, text="abc"))
    result = client.post("/cloud/test", json=body).json()
    assert (
        not result["ok"] and "401" in result["error"] and "abc" not in result["error"]
    )


@pytest.mark.parametrize("multipart", [True, False])
def test_upload(client, monkeypatch, multipart):
    def post(url, data, **kwargs):
        assert data["prompt"].startswith("VoxFlow, New York, ")
        assert len(data["prompt"].split()) == 200
        return httpx.Response(
            200,
            json={"text": "hello", "language": "en"},
            request=httpx.Request("POST", url),
        )

    monkeypatch.setattr(httpx, "post", post)
    wav = asr.wav_bytes(np.ones(16000))
    metadata = json.dumps(
        {
            "asr": {"backend": "cloud", "cloud_api_key": "abc"},
            "dictionary": [
                {"word": w} for w in ["VoxFlow", "New York", *map(str, range(250))]
            ],
        }
    )
    if multipart:
        response = client.post(
            "/transcribe/audio",
            files={"audio": ("audio.wav", wav)},
            data={"metadata": metadata},
        )
    else:
        response = client.post(
            "/transcribe/audio",
            content=wav,
            headers={"Content-Type": "audio/wav", "X-VoxFlow-Metadata": metadata},
        )
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["duration_ms"] == 1000 and result["language"] == "en"
    assert result["polished_text"] == "Hello."


def test_upload_errors(client):
    assert client.post("/transcribe/audio", content=b"bad").status_code == 400
    wav = asr.wav_bytes(np.ones(4000))
    response = client.post("/transcribe/audio", content=wav)
    assert (
        response.status_code == 400
        and "No speech model ready" in response.json()["detail"]
    )


def test_token(client, monkeypatch):
    assert client.get("/health").status_code == 200
    monkeypatch.setenv("VOXFLOW_API_TOKEN", "secret")
    assert client.get("/health").status_code == 401
    assert (
        client.get("/models", headers={"Authorization": "Bearer wrong"}).status_code
        == 401
    )
    assert (
        client.get("/health", headers={"Authorization": "Bearer secret"}).status_code
        == 200
    )
    with pytest.raises(WebSocketDisconnect), client.websocket_connect("/ws/events"):
        pass


def test_desktop_forwarding(monkeypatch):
    def post(url, headers, files, data, timeout):
        assert url == "https://remote.example/transcribe/audio"
        assert headers == {"Authorization": "Bearer demo"}
        assert files["file"][1].startswith(b"RIFF")
        assert json.loads(data["metadata"]) == {
            "language": "fr", "polishing": {"enabled": False}
        }
        return httpx.Response(
            200, json={"raw_text": "bonjour", "language": "fr"},
            request=httpx.Request("POST", url)
        )

    monkeypatch.setattr(httpx, "post", post)
    req = server.Stop(
        session_id="local", language="fr",
        app_context={"selected_text": "private"},
        polishing={"api_key": "private"},
        asr=ASR(backend="remote_voxflow", cloud_base_url="https://remote.example/", cloud_api_key="demo")
    )
    result = server.transcribe(req, np.zeros(16000, dtype=np.float32))
    assert result.text == "bonjour"
