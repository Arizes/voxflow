"""Shared, pooled HTTP clients for cloud providers.

Building an httpx client loads the system CA bundle and every new connection pays for a
TLS handshake. Reusing connections removes that cost from each dictation.
"""

import asyncio
from threading import Lock

import httpx

# Keep sockets warm between dictations; httpx's own default is only 5 seconds.
LIMITS = httpx.Limits(max_connections=20, max_keepalive_connections=10, keepalive_expiry=120)

_lock = Lock()
_sync = None
_async = None
_async_loop = None


def client():
    global _sync
    with _lock:
        if _sync is None:
            _sync = httpx.Client(transport=httpx.HTTPTransport(limits=LIMITS, retries=1))
        return _sync


def async_client():
    """An AsyncClient belongs to the event loop that opened its sockets."""
    global _async, _async_loop
    loop = asyncio.get_running_loop()
    if _async is None or _async_loop is not loop:
        _async = httpx.AsyncClient(transport=httpx.AsyncHTTPTransport(limits=LIMITS, retries=1))
        _async_loop = loop
    return _async


def post(url, **kwargs):
    try:
        return client().post(url, **kwargs)
    except httpx.RemoteProtocolError:
        # The server closed an idle pooled connection just as we reused it.
        return client().post(url, **kwargs)


def warm(url, timeout=10):
    """Open a pooled connection ahead of time. Failures surface on the real request."""
    try:
        client().get(url, timeout=timeout)
    except (httpx.HTTPError, httpx.InvalidURL, ValueError):
        pass


async def warm_async(url, json=None):
    try:
        if json is None:
            await async_client().get(url, timeout=10)
        else:
            await async_client().post(url, json=json, timeout=60)
    except (httpx.HTTPError, httpx.InvalidURL, ValueError):
        pass


async def close():
    global _sync, _async, _async_loop
    with _lock:
        sync, _sync = _sync, None
    pooled, loop = _async, _async_loop
    _async = _async_loop = None
    if sync:
        sync.close()
    if pooled and loop is asyncio.get_running_loop():
        await pooled.aclose()


def describe(exc):
    """Turn a provider failure into something the user can act on. Never includes the response body."""
    if isinstance(exc, httpx.HTTPStatusError):
        code = exc.response.status_code
        if code in (401, 403):
            return f"The provider rejected your API key (HTTP {code}). Check it in Models & Cloud Server."
        if code == 404:
            return "The provider does not recognize this URL or model (HTTP 404). Check Models & Cloud Server."
        if code == 413:
            return "This recording is too long for the provider (HTTP 413). Try a shorter dictation."
        if code == 429:
            return "Provider rate limit or quota reached (HTTP 429). Wait a moment and try again."
        if code >= 500:
            return f"The provider is having problems (HTTP {code}). Try again shortly."
        return f"The provider rejected the request (HTTP {code}). Check the model and settings."
    if isinstance(exc, httpx.TimeoutException):
        return "The transcription provider timed out. Check your connection and try again."
    return "Could not reach the transcription provider. Check your connection and the server URL."
