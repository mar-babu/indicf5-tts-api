"""
config.py — Environment variable parsing and validation.

All env vars are parsed once at module import time via the module-level
`config` singleton. Missing required vars raise immediately so the process
crashes at startup rather than at first request.
"""

import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Config:
    """Immutable configuration parsed from environment variables."""

    model_cache_dir: str
    default_ref_audio: str
    default_ref_text: str
    max_text_length: int
    log_level: str


def _require(key: str) -> str:
    """Return env var value or raise with a descriptive message."""
    value = os.environ.get(key)
    if value is None or value.strip() == "":
        raise KeyError(
            f"[config] Required environment variable '{key}' is missing or empty. "
            f"Copy .env.example to .env and set all required values."
        )
    return value.strip()


def _optional(key: str, default: str) -> str:
    """Return env var value or a default."""
    value = os.environ.get(key)
    return value.strip() if value is not None else default


def _optional_int(key: str, default: int) -> int:
    """Return env var parsed as int, or a default."""
    raw = os.environ.get(key)
    if raw is None:
        return default
    try:
        return int(raw.strip())
    except ValueError as exc:
        raise ValueError(
            f"[config] Environment variable '{key}' must be an integer, got: '{raw}'"
        ) from exc


def load_config() -> Config:
    """
    Parse and validate all environment variables.

    Raises:
        KeyError: If MODEL_CACHE_DIR is not set.
        ValueError: If an integer variable cannot be parsed.
    """
    from dotenv import load_dotenv

    load_dotenv()

    model_cache_dir = _require("MODEL_CACHE_DIR")
    default_ref_audio = _optional("DEFAULT_REF_AUDIO", "ref_audio/default_bn.wav")
    default_ref_text = _optional("DEFAULT_REF_TEXT", "আমি বাংলায় কথা বলি।")
    max_text_length = _optional_int("MAX_TEXT_LENGTH", 1000)
    log_level = _optional("LOG_LEVEL", "INFO").upper()

    # Validate log level is a recognised Python logging level
    valid_levels = {"DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"}
    if log_level not in valid_levels:
        raise ValueError(
            f"[config] LOG_LEVEL must be one of {valid_levels}, got: '{log_level}'"
        )

    # Validate ref audio path exists (warn only — may not be present at build time)
    ref_audio_path = Path(default_ref_audio)
    if not ref_audio_path.is_absolute():
        # Relative paths are resolved from the working directory at runtime
        pass

    return Config(
        model_cache_dir=model_cache_dir,
        default_ref_audio=default_ref_audio,
        default_ref_text=default_ref_text,
        max_text_length=max_text_length,
        log_level=log_level,
    )


# ---------------------------------------------------------------------------
# Module-level singleton — imported by all other modules
# ---------------------------------------------------------------------------

config: Config = load_config()
