"""
routes.py — FastAPI route handlers for the inference sidecar.

Two endpoints:
  POST /synthesize — Run TTS inference (async shell around sync GPU work).
  GET  /health     — Liveness + model readiness check.

The /synthesize endpoint uses run_in_executor to bridge the async/sync
boundary correctly. See the inline comment on WHY this is required.
"""

from __future__ import annotations

import asyncio
import base64
import logging
import tempfile
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Response

from config import config
from exceptions import ModelNotLoadedError
from model import is_model_loaded, synthesize_audio
from schemas import HealthResponse, SynthRequest

logger = logging.getLogger("inference")

router = APIRouter()


# ---------------------------------------------------------------------------
# POST /synthesize
# ---------------------------------------------------------------------------


@router.post("/synthesize")
async def synthesize_endpoint(request: SynthRequest) -> Response:
    """
    Run IndicF5 TTS inference and return raw WAV bytes.

    The actual GPU computation is synchronous and CPU/GPU-bound. We offload
    it to the default ThreadPoolExecutor via run_in_executor so the async
    event loop is NOT blocked — if we called synthesize_audio() directly,
    the entire Uvicorn server would stall for the duration of inference
    (10–60+ seconds), unable to serve /health checks or accept new requests.
    """
    if not is_model_loaded():
        raise ModelNotLoadedError("Model is not loaded yet — server is still starting up.")

    ref_audio_path: str = config.default_ref_audio
    ref_text: str = request.ref_text or config.default_ref_text
    temp_file_path: Optional[Path] = None

    try:
        # If the caller provided a custom reference audio, decode it to a temp file
        if request.ref_audio_b64 is not None:
            temp_file_path = _decode_ref_audio(request.ref_audio_b64)
            ref_audio_path = str(temp_file_path)

        # Offload synchronous GPU work to the thread pool.
        # run_in_executor(None, ...) uses the default ThreadPoolExecutor —
        # this keeps the async event loop free to handle concurrent requests
        # (health checks, other /synthesize submissions) while the GPU is busy.
        loop = asyncio.get_event_loop()
        audio_bytes: bytes = await loop.run_in_executor(
            None,
            synthesize_audio,
            request.text,
            ref_audio_path,
            ref_text,
        )

        # Log completion — NEVER log the actual text content in production
        logger.info(
            "Synthesis complete",
            extra={"text_length": len(request.text), "audio_size": len(audio_bytes)},
        )

        return Response(content=audio_bytes, media_type="audio/wav")

    finally:
        # Clean up the temp file regardless of success or failure
        if temp_file_path is not None:
            _cleanup_temp_file(temp_file_path)


def _decode_ref_audio(b64_data: str) -> Path:
    """
    Decode a base64-encoded WAV string to a named temporary file.

    The temp file is NOT auto-deleted (delete=False) so it survives until
    inference completes — the caller is responsible for cleanup via
    _cleanup_temp_file().

    Args:
        b64_data: Base64-encoded WAV bytes.

    Returns:
        Path to the temporary WAV file.

    Raises:
        ValueError: If the base64 data is invalid.
    """
    try:
        audio_data = base64.b64decode(b64_data, validate=True)
    except Exception as exc:
        raise ValueError(f"Invalid base64 audio data: {exc}") from exc

    tmp = tempfile.NamedTemporaryFile(suffix=".wav", delete=False)
    tmp.write(audio_data)
    tmp.close()

    return Path(tmp.name)


def _cleanup_temp_file(path: Path) -> None:
    """Silently remove a temp file — log but do not raise on failure."""
    try:
        path.unlink(missing_ok=True)
    except OSError as exc:
        logger.warning("Failed to clean up temp file %s: %s", path, exc)


# ---------------------------------------------------------------------------
# GET /health
# ---------------------------------------------------------------------------


@router.get("/health")
async def health_endpoint() -> HealthResponse:
    """
    Liveness and model readiness check.

    Returns 200 even if the model is not yet loaded — the `model_loaded`
    field distinguishes "server is up but model is still loading" from
    "server is up and ready to serve inference".
    """
    return HealthResponse(status="ok", model_loaded=is_model_loaded())
