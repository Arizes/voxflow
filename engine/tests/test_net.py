import asyncio
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from types import SimpleNamespace

import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from voxflow_engine import audio, net, server


@pytest.fixture
def provider():
    """A real keep-alive HTTP server that records connections and requests."""
    seen = SimpleNamespace(connections=0, requests=[], status=200, arrived=threading.Event())

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def setup(self):
            seen.connections += 1
            super().setup()

        def reply(self):
            self.rfile.read(int(self.headers.get("content-length", 0)))
            seen.requests.append((self.command, self.path))
            body = json.dumps({"text": "hello", "language": "en"}).encode()
            self.send_response(seen.status)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            seen.arrived.set()

        do_GET = do_POST = reply

        def log_message(self, *args):
            pass

    http = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    http.daemon_threads = True
    threading.Thread(target=http.serve_forever, daemon=True).start()
    seen.url = f"http://127.0.0.1:{http.server_port}"
    yield seen
    http.shutdown()
    http.server_close()


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.delenv("VOXFLOW_API_TOKEN", raising=False)
    monkeypatch.setattr(server.models, "root", tmp_path)
    monkeypatch.setattr(audio.AudioRecorder, "start", lambda *args: None)
    monkeypatch.setattr(
        audio.AudioRecorder, "stop", lambda self: audio.Recording(np.ones(1600, "f"), 1000, 900)
    )
    with TestClient(server.app) as client:
        yield client


def test_connections_are_reused(provider):
    for _ in range(4):
        net.post(provider.url + "/x", json={}, timeout=5)
    assert len(provider.requests) == 4 and provider.connections == 1
    asyncio.run(net.close())


def test_async_client_follows_the_loop(provider):
    async def call():
        return (await net.async_client().get(provider.url)).status_code

    assert asyncio.run(call()) == asyncio.run(call()) == 200


def test_retries_when_a_pooled_connection_was_closed(monkeypatch):
    calls = []

    def post(self, url, **kwargs):
        calls.append(url)
        if len(calls) == 1:
            raise httpx.RemoteProtocolError("Server disconnected")
        return httpx.Response(200)

    monkeypatch.setattr(httpx.Client, "post", post)
    assert net.post("http://x").status_code == 200 and len(calls) == 2


def test_recording_opens_the_connection_that_transcription_uses(client, provider):
    config = {"backend": "cloud", "cloud_base_url": provider.url, "cloud_api_key": "abc"}
    sid = client.post("/recording/start", json={"asr": config}).json()["session_id"]
    assert provider.arrived.wait(5)
    result = client.post("/recording/stop", json={"session_id": sid, "asr": config})
    assert result.json()["polished_text"] == "Hello."
    assert provider.requests == [("GET", "/models"), ("POST", "/audio/transcriptions")]


@pytest.mark.parametrize("base", ["", "/api"])
def test_ollama_model_is_loaded_while_speaking(client, provider, base):
    polishing = {"provider": "ollama", "base_url": provider.url + base}
    sid = client.post("/recording/start", json={"polishing": polishing}).json()["session_id"]
    assert provider.arrived.wait(5)
    assert provider.requests == [("POST", "/api/generate")]
    client.post("/recording/cancel", json={"session_id": sid})


def test_unreachable_provider_does_not_block_recording(client):
    dead = {"backend": "cloud", "cloud_base_url": "http://127.0.0.1:9", "cloud_api_key": "abc"}
    sid = client.post("/recording/start", json={"asr": dead}).json()["session_id"]
    result = client.post("/recording/stop", json={"session_id": sid, "asr": dead})
    assert result.status_code == 502 and "Could not reach" in result.json()["detail"]
    assert client.post("/recording/start", json={}).status_code == 200
    client.post("/recording/cancel", json={})


@pytest.mark.parametrize("status,text", [(401, "API key"), (429, "rate limit"), (503, "problems")])
def test_provider_errors_are_specific(client, provider, status, text):
    provider.status = status
    config = {"backend": "cloud", "cloud_base_url": provider.url, "cloud_api_key": "abc"}
    sid = client.post("/recording/start", json={}).json()["session_id"]
    result = client.post("/recording/stop", json={"session_id": sid, "asr": config})
    assert result.status_code == 502
    assert text in result.json()["detail"] and str(status) in result.json()["detail"]


def test_opaque_origins_are_rejected(client):
    # Any website can obtain the "null" origin with a sandboxed iframe.
    response = client.get("/health", headers={"origin": "null"})
    assert "access-control-allow-origin" not in response.headers
    with (
        pytest.raises(WebSocketDisconnect),
        client.websocket_connect("/ws/events", headers={"origin": "null"}),
    ):
        pass


def test_state_events_survive_a_slow_client():
    async def scenario():
        queue = asyncio.Queue(2)
        for _ in range(5):
            server.Events.enqueue(queue, {"type": "audio_level"})
        server.Events.enqueue(queue, {"type": "state"})
        server.Events.enqueue(queue, {"type": "audio_level"})
        return [queue.get_nowait()["type"] for _ in range(2)]

    assert asyncio.run(scenario())[-1] == "state"


def test_overflow_keeps_the_recording():
    recorder = audio.AudioRecorder(lambda event: None)
    recorder.blocks = [np.full(480, 0.05, "f")] * 20
    recorder.frames = 20
    recorder.error = "Microphone input overflow."
    assert recorder.stop().duration_ms == 600
    recorder.blocks = []
    with pytest.raises(RuntimeError, match="overflow"):
        recorder.stop()
