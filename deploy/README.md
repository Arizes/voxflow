# Run VoxFlow without downloading models to your device

## Use a hosted provider

1. In **Models & Cloud Server**, choose a provider and enter its API key. The engine sends audio and dictionary terms to that provider. Leave polishing on deterministic rules if you want to keep the transcript away from a second service.
2. For **Groq**, [create a key](https://console.groq.com/keys), choose the cloud backend, set the base URL to `https://api.groq.com/openai/v1` and select `whisper-large-v3-turbo`. Groq lists [free plan limits](https://console.groq.com/docs/rate-limits) for this model. VoxFlow includes up to 200 dictionary words in the prompt.
3. For **Deepgram**, [create a key](https://console.deepgram.com/), choose Deepgram, use `https://api.deepgram.com/v1` and select `nova-3`. Deepgram advertises a [one-time $200 credit](https://deepgram.com/pricing). The engine includes up to 50 [keyterms](https://developers.deepgram.com/docs/keyterm). Keyterms can cost extra. If the connection test reports 403, check whether the key can list projects.
4. Test the connection, then dictate a short phrase. The test checks API access. Only a transcription verifies the selected model.
5. For cloud grammar correction, choose OpenAI-compatible polishing, enter the provider's base URL and key, and select a chat model available to your account. For Groq use the same base URL as above. Polishing sends text and the supplied context to the provider.

## Host a private server with Docker

Run these commands from `deploy/` on the host with Docker Compose installed. The examples use a POSIX shell.

```sh
umask 077
if [ ! -f .env ]; then
  printf 'VOXFLOW_API_TOKEN=%s\n' "$(openssl rand -hex 32)" > .env
fi
export VOXFLOW_API_TOKEN="$(sed -n 's/^VOXFLOW_API_TOKEN=//p' .env)"
: "${VOXFLOW_API_TOKEN:?Set VOXFLOW_API_TOKEN in .env}"
docker compose up -d
url=http://127.0.0.1:18421
curl -fsS -H "Authorization: Bearer $VOXFLOW_API_TOKEN" "$url/health"
```

Compose binds to loopback. The token is optional for localhost. Set it before enabling any remote access. Keep the token private. Anyone with it can manage models and make provider requests from the server. Treat this as a single-user service. The named volume `voxflow-models` survives container replacement.

For a VPS, install Tailscale on the host and clients, sign into the same tailnet and run `tailscale serve --bg http://127.0.0.1:18421` on the host. Use the HTTPS URL it prints and the server token in clients that support remote uploads. Keep TCP 18421 closed to the internet. If using another reverse proxy, configure HTTPS and preserve the Authorization header.

### Download a model on the server

```sh
curl -fsS -X POST -H "Authorization: Bearer $VOXFLOW_API_TOKEN" "$url/models/whisper-small/download"
curl -fsS -H "Authorization: Bearer $VOXFLOW_API_TOKEN" "$url/models"
```

Repeat the second command until `whisper-small` shows as installed. The first upload specifying this model loads it automatically. To use a hosted provider instead, supply its ASR settings in the upload metadata and skip the download.

## Host on Modal

Modal's [Starter plan](https://modal.com/pricing) lists $30 in monthly compute credits. GPU time and storage can exceed the credit. Check your spending limits before deploying.

1. Install the CLI with `python -m pip install -U modal` and run `python -m modal setup`.
2. In the Modal dashboard, create a secret named `voxflow` with a random, nonempty `VOXFLOW_API_TOKEN`. The public endpoint requires this secret.
3. From `deploy/`, run `modal run modal_app.py::cache_model --model whisper-small`. This downloads weights to a [persistent volume](https://modal.com/docs/guide/volumes) before the server starts. Skip this for hosted ASR.
4. Run `modal deploy modal_app.py` for CPU or `VOXFLOW_GPU=T4 modal deploy modal_app.py` for CUDA Whisper. Only faster-whisper uses the GPU setting. Redeploy after caching additional models so fresh containers see the files.
5. Set `url` to the printed [ASGI endpoint](https://modal.com/docs/guide/webhooks) without a trailing slash and set `VOXFLOW_API_TOKEN` in the client shell to match the secret. Send the upload below. Always specify a backend because active model selection resets on cold starts.

## Upload audio from desktop or mobile

Capture audio on the client. Send a 16-bit PCM WAV (mono or stereo, 8–96 kHz, at most 32 MiB and ten minutes). The server returns the same transcript, polished text and statistics as `/recording/stop`.

```sh
curl -fsS -H "Authorization: Bearer $VOXFLOW_API_TOKEN" \
  -F 'file=@speech.wav;type=audio/wav' \
  -F 'metadata={"asr":{"backend":"whisper-small"},"language":"auto","dictionary":[{"word":"VoxFlow"}]}' \
  "$url/transcribe/audio"
```

The multipart file field can also be named `audio`. For a raw WAV, use `Content-Type: audio/wav` and put the JSON in `X-VoxFlow-Metadata`. Prefer multipart for large dictionaries. Metadata follows the recording stop schema with an optional session ID. Hosted ASR uses `asr.backend` set to `cloud` or `deepgram`, plus `asr.cloud_api_key`, `asr.cloud_base_url` and `asr.cloud_model`. Only send credentials to a server you trust over HTTPS. Keep credentials out of URLs and logs.
