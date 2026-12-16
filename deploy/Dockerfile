FROM python:3.12-slim
ENV VOXFLOW_MODELS_DIR=/data/models PYTHONUNBUFFERED=1
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 libportaudio2 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home voxflow && mkdir -p /data/models && chown voxflow /data/models
WORKDIR /opt/engine
COPY pyproject.toml ./
COPY voxflow_engine ./voxflow_engine
RUN pip install --no-cache-dir ".[asr]"
USER voxflow
EXPOSE 18421
CMD ["uvicorn", "voxflow_engine.server:app", "--host", "0.0.0.0", "--port", "18421"]
