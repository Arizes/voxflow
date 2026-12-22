from typing import Literal

from pydantic import BaseModel, Field

Mode = Literal["dictation", "command"]


class Context(BaseModel):
    app_name: str = ""
    window_title: str = ""
    category: Literal[
        "code", "email", "work_messaging", "personal_messaging", "ai_terminal", "other"
    ] = "other"
    style: Literal["formal", "casual", "very_casual", "excited", "code", "raw"] = "formal"
    selected_text: str = ""
    text_before_cursor: str = ""
    text_after_cursor: str = ""


class Entry(BaseModel):
    word: str = Field(min_length=1)
    misheard_as: list[str] = []


class Snippet(BaseModel):
    trigger: str = Field(min_length=1)
    expansion: str


class Polishing(BaseModel):
    enabled: bool = True
    provider: Literal["deterministic", "ollama", "openai_compatible"] = "deterministic"
    base_url: str = "http://127.0.0.1:11434"
    api_key: str = Field(default="", repr=False)
    model: str = "qwen3:1.7b"
    timeout_ms: int = Field(default=1500, gt=0)


class ASR(BaseModel):
    backend: Literal[
        "parakeet-ultra",
        "parakeet-v3",
        "parakeet-v2",
        "cohere-transcribe-nano",
        "cohere-transcribe",
        "qwen3-asr-0.6b",
        "qwen3-asr-1.7b",
        "whisper-turbo",
        "whisper-small",
        "cloud",
        "deepgram",
        "remote_voxflow",
    ] = "parakeet-ultra"
    cloud_base_url: str = "https://api.groq.com/openai/v1"
    cloud_api_key: str = Field(default="", repr=False)
    cloud_model: str = "whisper-large-v3-turbo"


class CloudTest(BaseModel):
    kind: Literal["asr", "polishing"]
    provider: Literal["groq", "deepgram", "openai", "ollama", "openai_compatible", "remote_voxflow"]
    base_url: str = ""
    api_key: str = Field(default="", repr=False)
    model: str = ""


class Options(BaseModel):
    app_context: Context = Context()
    dictionary: list[Entry] = []
    snippets: list[Snippet] = []
    polishing: Polishing = Polishing()
    mode: Mode = "dictation"


class PolishRequest(Options):
    raw_text: str
    instruction: str = ""


class Start(BaseModel):
    device_id: int | None = None
    whisper_mode: bool = False
    mode: Mode = "dictation"
    # Optional: lets the engine open provider connections while the user speaks.
    asr: ASR | None = None
    polishing: Polishing | None = None


class Cancel(BaseModel):
    session_id: str | None = None


class Stop(Options):
    session_id: str
    language: str = "auto"
    asr: ASR = ASR()
