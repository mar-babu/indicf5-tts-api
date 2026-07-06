# CLAUDE.md — inference/ (Python / FastAPI)

> Read the root `../CLAUDE.md` first for system architecture, env vars, and shared rules.

---

## Stack

| Layer | Technology |
|-------|-----------|
| Runtime | Python 3.11+ |
| Framework | FastAPI 0.111+ |
| ASGI Server | Uvicorn |
| ML Framework | PyTorch 2.x (CUDA 12+) |
| TTS Engine | f5-tts (IndicF5 checkpoint from ai4bharat) |
| Audio I/O | soundfile, numpy |
| Model Hub | huggingface_hub |
| Validation | Pydantic v2 |
| Env config | python-dotenv |
| Linter | Flake8 + flake8-bugbear |
| Formatter | Black + isort |
| Type checker | mypy (strict) |
| Testing | pytest + httpx (async client) |

---

## Project Structure

```
inference/
├── CLAUDE.md
├── main.py               ← FastAPI app + lifespan startup/shutdown
├── model.py              ← IndicF5 loader, inference function (singleton)
├── schemas.py            ← Pydantic request/response models
├── config.py             ← Env var parsing + validation (fail-fast)
├── audio_utils.py        ← WAV post-processing helpers
├── exceptions.py         ← Custom exception classes
├── logger.py             ← Structured JSON logger setup
├── requirements.txt      ← Pinned production deps
├── requirements-dev.txt  ← Dev/test deps
├── Dockerfile
├── .flake8
├── pyproject.toml        ← Black + isort + mypy config
└── ref_audio/
    └── default_bn.wav    ← Default Bengali reference voice (committed)
```

---

## Code Formatting

```toml
# pyproject.toml

[tool.black]
line-length = 100
target-version = ["py311"]
skip-string-normalization = false

[tool.isort]
profile = "black"
line_length = 100
known_first_party = ["model", "schemas", "config", "audio_utils", "exceptions", "logger"]

[tool.mypy]
python_version = "3.11"
strict = true
disallow_untyped_defs = true
disallow_any_generics = true
warn_return_any = true
warn_unused_ignores = true
```

```ini
# .flake8
[flake8]
max-line-length = 100
extend-ignore = E203, W503
per-file-ignores =
    __init__.py: F401
```

---

## Naming Conventions

| Construct | Convention | Example |
|-----------|-----------|---------|
| Files / modules | `snake_case.py` | `audio_utils.py` |
| Classes | `PascalCase` | `ModelManager`, `SynthRequest` |
| Functions | `snake_case` verb+noun | `load_model`, `run_synthesis` |
| Variables | `snake_case` | `audio_bytes`, `ref_text` |
| Constants | `UPPER_SNAKE_CASE` | `MAX_TEXT_LENGTH`, `DEFAULT_REF_TEXT` |
| Pydantic models | `PascalCase` | `SynthRequest`, `HealthResponse` |
| Async functions | prefix `async` when I/O-bound, sync when CPU/GPU-bound | see below |

---

## Type Annotations (Mandatory — No Exceptions)

Every function must have full type annotations. `mypy --strict` must pass.

```python
# ✅ Good
def save_audio(audio_bytes: bytes, output_path: str) -> None:
    ...

async def synthesize_endpoint(request: SynthRequest) -> Response:
    ...

# ❌ Bad — no return type, no param types
def save_audio(audio_bytes, output_path):
    ...
```

Use `Optional[T]` (or `T | None` in Python 3.10+) for nullable fields. Never use bare `dict` or `list` — use `dict[str, Any]` or `list[str]`.

---

## Pydantic v2 Schemas

All API request/response shapes defined in `schemas.py`. Never use raw `dict` in route handlers.

```python
# schemas.py
from pydantic import BaseModel, Field, field_validator


class SynthRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=1000, description="Bengali input text")
    ref_audio_b64: str | None = Field(None, description="Base64-encoded custom reference WAV")
    ref_text: str | None = Field(None, description="Transcript of the reference audio")

    @field_validator("text")
    @classmethod
    def must_contain_bengali(cls, v: str) -> str:
        bengali_range = range(0x0980, 0x09FF + 1)
        has_bengali = any(ord(c) in bengali_range for c in v)
        if not has_bengali:
            raise ValueError("Text must contain Bengali characters")
        return v.strip()


class JobResponse(BaseModel):
    status: str
    message: str


class HealthResponse(BaseModel):
    status: str
    model_loaded: bool
```

---

## Model Singleton Pattern

The IndicF5 model is **loaded once at startup** and reused for all requests. GPU memory is precious — never reload the model per request.

```python
# model.py

from __future__ import annotations
import asyncio
import logging
from pathlib import Path
import threading

logger = logging.getLogger(__name__)

_model: object | None = None          # typed as object; narrowed internally
_model_lock = threading.Lock()        # thread-safe initialization guard


def load_model(cache_dir: str) -> None:
    """
    Load IndicF5 checkpoint into GPU memory.
    Call once at application startup via lifespan event.
    Thread-safe via _model_lock.
    """
    global _model
    with _model_lock:
        if _model is not None:
            logger.info("Model already loaded, skipping.")
            return
        try:
            from huggingface_hub import snapshot_download
            logger.info("Downloading IndicF5 checkpoint...")
            snapshot_download("ai4bharat/IndicF5", local_dir=cache_dir)

            from f5_tts.api import F5TTS
            _model = F5TTS(model_type="F5-TTS")
            logger.info("IndicF5 model loaded successfully.")
        except Exception as exc:
            logger.critical("Failed to load model: %s", exc)
            raise


def is_model_loaded() -> bool:
    return _model is not None


def synthesize_audio(
    text: str,
    ref_audio_path: str,
    ref_text: str,
) -> bytes:
    """
    Run synchronous TTS inference.
    This is CPU/GPU-bound — always call via run_in_executor, never directly in async context.

    Returns:
        Raw WAV bytes of generated speech.

    Raises:
        RuntimeError: If model is not loaded.
        ValueError: If input text is empty after stripping.
    """
    if _model is None:
        raise RuntimeError("Model not loaded. Call load_model() at startup.")

    text = text.strip()
    if not text:
        raise ValueError("Input text is empty after stripping.")

    # f5-tts inference — blocking GPU call
    wav, sample_rate, _ = _model.infer(  # type: ignore[union-attr]
        ref_file=ref_audio_path,
        ref_text=ref_text,
        gen_text=text,
        seed=-1,
    )

    return _wav_array_to_bytes(wav, sample_rate)


def _wav_array_to_bytes(wav: object, sample_rate: int) -> bytes:
    """Convert numpy WAV array to in-memory WAV bytes without disk I/O."""
    import io
    import soundfile as sf
    import numpy as np

    buffer = io.BytesIO()
    sf.write(buffer, np.array(wav), sample_rate, format="WAV")
    buffer.seek(0)
    return buffer.read()
```

---

## Async / Sync Boundary Rules

IndicF5 inference is **synchronous and GPU-bound**. FastAPI is async. Bridge them correctly:

```python
# ✅ Correct — offload blocking GPU work to thread pool
@app.post("/synthesize")
async def synthesize_endpoint(request: SynthRequest) -> Response:
    loop = asyncio.get_event_loop()
    audio_bytes = await loop.run_in_executor(
        None,                 # uses default ThreadPoolExecutor
        synthesize_audio,     # the sync GPU function
        request.text,
        ref_audio_path,
        ref_text,
    )
    return Response(content=audio_bytes, media_type="audio/wav")

# ❌ Wrong — calling blocking code directly in async route starves the event loop
@app.post("/synthesize")
async def synthesize_endpoint(request: SynthRequest) -> Response:
    audio_bytes = synthesize_audio(request.text, ...)  # blocks entire server
    ...
```

**Rule:** If a function does I/O (disk, network) → `async def`. If it does computation (GPU, CPU-heavy) → `def` + call via `run_in_executor`.

---

## Clean Code Standards

### Functions
- **Single responsibility** — one function does one thing
- **Max 25 lines** per function body — extract helpers if longer
- **No positional magic** — use keyword arguments for functions with 3+ params
- **Guard clauses first** — validate/check conditions at the top, return/raise early
- **No bare `except:`** — always catch specific exception types

```python
# ✅ Good — guard clauses, specific exceptions, single responsibility
def synthesize_audio(text: str, ref_audio_path: str, ref_text: str) -> bytes:
    if _model is None:
        raise RuntimeError("Model not loaded")
    if not text.strip():
        raise ValueError("Text cannot be empty")
    if not Path(ref_audio_path).exists():
        raise FileNotFoundError(f"Reference audio not found: {ref_audio_path}")

    wav, sr, _ = _model.infer(ref_file=ref_audio_path, ref_text=ref_text, gen_text=text)
    return _wav_array_to_bytes(wav, sr)

# ❌ Bad — nested, bare except, mixed concerns
def synthesize(text, path, ref):
    try:
        if text:
            wav, sr, _ = _model.infer(...)
            buf = io.BytesIO()
            sf.write(buf, wav, sr)
            return buf.read()
    except:
        return None
```

### Module-Level Constants

```python
# config.py — all env parsing here, imported elsewhere
import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Config:
    model_cache_dir: str
    default_ref_audio: str
    default_ref_text: str
    max_text_length: int
    log_level: str


def load_config() -> Config:
    return Config(
        model_cache_dir=os.environ["MODEL_CACHE_DIR"],
        default_ref_audio=os.environ.get("DEFAULT_REF_AUDIO", "ref_audio/default_bn.wav"),
        default_ref_text=os.environ.get("DEFAULT_REF_TEXT", "আমি বাংলায় কথা বলি।"),
        max_text_length=int(os.environ.get("MAX_TEXT_LENGTH", "1000")),
        log_level=os.environ.get("LOG_LEVEL", "INFO"),
    )
```

---

## FastAPI Application Structure

```python
# main.py
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from config import load_config
from logger import setup_logger
from model import load_model
from routes import router

config = load_config()
logger = setup_logger(config.log_level)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Load model at startup; clean up at shutdown."""
    logger.info("Starting up — loading IndicF5 model...")
    loop = asyncio.get_event_loop()
    await loop.run_in_executor(None, load_model, config.model_cache_dir)
    logger.info("Startup complete.")
    yield
    logger.info("Shutting down.")


app = FastAPI(
    title="IndicF5 TTS Inference Sidecar",
    description="Internal-only service. Not exposed to public internet.",
    version="1.0.0",
    lifespan=lifespan,
    docs_url=None,   # disable Swagger UI in production
    redoc_url=None,
)

app.include_router(router)
```

---

## Exception Handling

```python
# exceptions.py
class TTSBaseError(Exception):
    """Base class for all TTS service errors."""


class ModelNotLoadedError(TTSBaseError):
    """Raised when inference is attempted before model is ready."""


class InvalidInputError(TTSBaseError):
    """Raised when input text fails validation."""


class InferenceError(TTSBaseError):
    """Raised when the f5-tts model raises an unexpected error."""
```

```python
# In main.py — register exception handlers
from fastapi import Request
from fastapi.responses import JSONResponse

@app.exception_handler(InvalidInputError)
async def invalid_input_handler(request: Request, exc: InvalidInputError) -> JSONResponse:
    return JSONResponse(status_code=400, content={"error": str(exc), "code": "INVALID_INPUT"})

@app.exception_handler(ModelNotLoadedError)
async def model_not_loaded_handler(request: Request, exc: ModelNotLoadedError) -> JSONResponse:
    return JSONResponse(status_code=503, content={"error": "Model not ready", "code": "MODEL_NOT_READY"})
```

---

## Logging

```python
# logger.py
import logging
import sys


def setup_logger(level: str = "INFO") -> logging.Logger:
    logging.basicConfig(
        level=level.upper(),
        format='{"time": "%(asctime)s", "level": "%(levelname)s", "module": "%(module)s", "msg": "%(message)s"}',
        stream=sys.stdout,
    )
    return logging.getLogger("inference")

# Usage in any module
logger = logging.getLogger("inference")
logger.info("Synthesis complete", extra={"text_length": len(text), "audio_bytes": len(result)})
# ⚠️ NEVER log the actual text content in production
```

---

## Testing Standards

```python
# tests/test_synthesize.py
import pytest
from httpx import AsyncClient
from unittest.mock import patch

from main import app


@pytest.mark.asyncio
async def test_health_ok() -> None:
    async with AsyncClient(app=app, base_url="http://test") as client:
        response = await client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


@pytest.mark.asyncio
async def test_synthesize_rejects_empty_text() -> None:
    async with AsyncClient(app=app, base_url="http://test") as client:
        response = await client.post("/synthesize", json={"text": ""})
    assert response.status_code == 422  # Pydantic validation


@pytest.mark.asyncio
async def test_synthesize_rejects_non_bengali() -> None:
    async with AsyncClient(app=app, base_url="http://test") as client:
        response = await client.post("/synthesize", json={"text": "hello world"})
    assert response.status_code == 400
```

---

## Dockerfile (inference/)

```dockerfile
FROM python:3.11-slim AS base
WORKDIR /app

# System deps for audio libs
RUN apt-get update && apt-get install -y \
    libsndfile1 ffmpeg git \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# Pre-download model at build time (optional — or download at startup)
# RUN python -c "from huggingface_hub import snapshot_download; snapshot_download('ai4bharat/IndicF5', local_dir='model_cache')"

EXPOSE 8001
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8001", "--workers", "1"]
# workers=1 is intentional: single GPU process, single worker to avoid OOM
```

---

## Commands Reference

```bash
# Create virtual environment
python -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate

# Install deps
pip install -r requirements.txt
pip install -r requirements-dev.txt

# Format
black .
isort .

# Lint
flake8 .

# Type check
mypy .

# Test
pytest -v

# Run dev server
uvicorn main:app --host 0.0.0.0 --port 8001 --reload
# Note: --reload should NOT be used in production (reloads model on every change)

# Run production
uvicorn main:app --host 0.0.0.0 --port 8001 --workers 1
```
