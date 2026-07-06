"""
model.py — IndicF5 model singleton: loader, health check, and inference.

The model is loaded ONCE at application startup via load_model() called
inside FastAPI's lifespan event. All subsequent requests reuse the same
in-memory GPU object — never reload per request.

Threading notes:
  - load_model() is protected by _model_lock for safe concurrent startup.
  - synthesize_audio() is synchronous and GPU-bound. Call it via
    asyncio.get_event_loop().run_in_executor(None, synthesize_audio, ...)
    from async route handlers — never call it directly in an async context.
"""

from __future__ import annotations

import logging
import threading
from pathlib import Path
from typing import Any, Optional

import numpy as np

from audio_utils import wav_array_to_bytes
from exceptions import InferenceError, InvalidInputError, ModelNotLoadedError

logger = logging.getLogger("inference")

# ---------------------------------------------------------------------------
# Singleton state — module-level, protected by _model_lock
# ---------------------------------------------------------------------------

_model: Optional[object] = None
_model_lock: threading.Lock = threading.Lock()


# ---------------------------------------------------------------------------
# Loader
# ---------------------------------------------------------------------------


def load_model(cache_dir: str) -> None:
    """
    Download the IndicF5 checkpoint and load it into memory.

    Thread-safe: subsequent calls while the model is already loaded are
    no-ops (idempotent). The lock prevents double-initialisation if two
    workers somehow call this concurrently during startup.

    Args:
        cache_dir: Local directory to store the downloaded model weights.
                   Used by transformers as the cache directory.

    Raises:
        Any exception raised by transformers or IndicF5 is logged at
        CRITICAL level then re-raised — never silently swallowed.
    """
    global _model

    with _model_lock:
        if _model is not None:
            logger.info("Model already loaded — skipping re-initialisation.")
            return

        try:
            _model = _instantiate_model(cache_dir)
            logger.info("IndicF5 model loaded successfully.")
        except Exception as exc:
            logger.critical("Failed to load IndicF5 model: %s", exc)
            raise


def _instantiate_model(cache_dir: str) -> object:
    """
    Load IndicF5 using the official transformers AutoModel pattern.

    Uses AutoModel.from_pretrained with trust_remote_code=True as per
    the official ai4bharat/IndicF5 HuggingFace documentation.
    """
    from transformers import AutoModel  # type: ignore[import-untyped]
    import transformers.utils.import_utils as import_utils

    # Monkey-patch accelerate detection to prevent transformers from using
    # meta tensors. ai4bharat/IndicF5's custom __init__ has hardcoded logic
    # that crashes when init_empty_weights() is active.
    import_utils.is_accelerate_available = lambda *args, **kwargs: False

    logger.info("Loading IndicF5 model from 'ai4bharat/IndicF5' ...")
    model: object = AutoModel.from_pretrained(
        "ai4bharat/IndicF5",
        trust_remote_code=True,
        cache_dir=cache_dir,
    )
    return model


# ---------------------------------------------------------------------------
# Health check
# ---------------------------------------------------------------------------


def is_model_loaded() -> bool:
    """Return True once load_model() has completed successfully."""
    return _model is not None


# ---------------------------------------------------------------------------
# Inference
# ---------------------------------------------------------------------------


def synthesize_audio(
    text: str,
    ref_audio_path: str,
    ref_text: str,
) -> bytes:
    """
    Run synchronous TTS inference using the loaded IndicF5 model.

    This function is CPU/GPU-bound. Always call it via run_in_executor
    from async route handlers — never await it directly:

        loop = asyncio.get_event_loop()
        audio_bytes = await loop.run_in_executor(
            None, synthesize_audio, text, ref_audio_path, ref_text
        )

    Args:
        text:           Bengali input text (must contain Bengali characters).
        ref_audio_path: Absolute or relative path to the reference WAV file.
        ref_text:       Verbatim transcript of the reference audio.

    Returns:
        Raw WAV bytes of the synthesised speech.

    Raises:
        ModelNotLoadedError:  If load_model() has not been called yet.
        InvalidInputError:    If text is empty after stripping whitespace.
        FileNotFoundError:    If ref_audio_path does not exist on disk.
        InferenceError:       If the model raises an unexpected error.
    """
    _assert_model_loaded()
    _assert_text_valid(text)
    _assert_ref_audio_exists(ref_audio_path)

    clean_text = text.strip()

    try:
        wav = _run_inference(clean_text, ref_audio_path, ref_text)
    except (ModelNotLoadedError, InvalidInputError, FileNotFoundError):
        raise
    except Exception as exc:
        raise InferenceError(f"IndicF5 inference failed: {exc}") from exc

    # IndicF5 outputs at 24000 Hz sample rate
    return wav_array_to_bytes(wav, 24000)


# ---------------------------------------------------------------------------
# Private helpers
# ---------------------------------------------------------------------------


def _assert_model_loaded() -> None:
    if _model is None:
        raise ModelNotLoadedError(
            "Model is not loaded. load_model() must be called during application startup."
        )


def _assert_text_valid(text: str) -> None:
    if not text.strip():
        raise InvalidInputError("Input text is empty after stripping whitespace.")


def _assert_ref_audio_exists(ref_audio_path: str) -> None:
    path = Path(ref_audio_path)
    if not path.exists():
        raise FileNotFoundError(f"Reference audio file not found: {path}")


def _run_inference(
    text: str,
    ref_audio_path: str,
    ref_text: str,
) -> np.ndarray:
    """
    Call the IndicF5 model and return the wav array.

    The official IndicF5 API uses the model as a callable:
        audio = model(text, ref_audio_path=..., ref_text=...)
    Returns a numpy array. If int16, we normalize to float32.
    """
    # _model is confirmed non-None by _assert_model_loaded() before this call
    model_fn: Any = _model
    wav_raw: Any = model_fn(
        text,
        ref_audio_path=ref_audio_path,
        ref_text=ref_text,
    )

    wav: np.ndarray = np.array(wav_raw, dtype=np.float32)

    # Normalize int16 range to float32 [-1, 1] if needed
    if wav_raw.dtype == np.int16:
        wav = wav / 32768.0

    return wav

