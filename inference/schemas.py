"""
schemas.py — Pydantic v2 request and response models.

All API request/response shapes are defined here — never use raw dict in
route handlers. The SynthRequest validator enforces Bengali character presence
as a belt-and-suspenders check (the Node.js API validates too, per CLAUDE.md).
"""
from __future__ import annotations

from pydantic import BaseModel, Field, field_validator
from typing import Optional

from config import config

# Unicode range for Bengali script (U+0980 – U+09FF)
_BENGALI_START: int = 0x0980
_BENGALI_END: int = 0x09FF


class SynthRequest(BaseModel):
    """Request body for POST /synthesize."""

    text: str = Field(
        ...,
        min_length=1,
        max_length=config.max_text_length,
        description="Bengali input text to synthesise. Must contain at least one Bengali character.",
    )
    ref_audio_b64: Optional[str] = Field(
        None,
        description=(
            "Base64-encoded custom reference WAV file. "
            "When omitted the server uses the default Bengali reference voice."
        ),
    )
    ref_text: Optional[str] = Field(
        None,
        description=(
            "Verbatim transcript of the reference audio used for voice alignment. "
            "Required when ref_audio_b64 is provided."
        ),
    )

    @field_validator("text")
    @classmethod
    def must_contain_bengali(cls, value: str) -> str:
        """
        Strip surrounding whitespace then verify the text contains at least
        one character in the Bengali Unicode block (U+0980 – U+09FF).

        Raises:
            ValueError: If no Bengali characters are found after stripping.
        """
        stripped = value.strip()
        if not stripped:
            raise ValueError("Text cannot be empty or whitespace only.")

        has_bengali = any(_BENGALI_START <= ord(char) <= _BENGALI_END for char in stripped)
        if not has_bengali:
            raise ValueError(
                "Text must contain at least one Bengali character "
                f"(Unicode range U+{_BENGALI_START:04X}–U+{_BENGALI_END:04X})."
            )

        return stripped


class HealthResponse(BaseModel):
    """Response body for GET /health."""

    status: str = Field(..., description="Always 'ok' when the service is reachable.")
    model_loaded: bool = Field(
        ...,
        description="True once the IndicF5 model has been loaded into GPU memory.",
    )


class ErrorResponse(BaseModel):
    """Standard error envelope returned by all exception handlers."""

    error: str = Field(..., description="Human-readable error description.")
    code: str = Field(..., description="Machine-readable error code in UPPER_SNAKE_CASE.")
