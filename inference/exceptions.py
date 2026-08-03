"""
exceptions.py — Custom exception hierarchy for the TTS inference sidecar.

All application exceptions inherit from TTSBaseError so callers can catch
the entire family with a single `except TTSBaseError` if needed, while still
being able to handle each subclass precisely in FastAPI exception handlers.
"""


class TTSBaseError(Exception):
    """
    Base class for all TTS service errors.

    Catch this to handle any application-level error without masking
    unexpected third-party library exceptions.
    """


class ModelNotLoadedError(TTSBaseError):
    """
    Raised when inference is attempted before the model has been loaded.

    This should only occur if:
    - A /synthesize request arrives before the FastAPI lifespan startup completes.
    - The model failed to load at startup and the server was not shut down.

    FastAPI exception handler maps this to HTTP 503 Service Unavailable.
    """


class InvalidInputError(TTSBaseError):
    """
    Raised when the input text fails application-level validation.

    This is distinct from Pydantic's ValidationError (HTTP 422) — it covers
    semantic checks that Pydantic cannot express, such as:
    - Text that contains no Bengali characters after stripping whitespace.
    - Text that exceeds MAX_TEXT_LENGTH after stripping (belt-and-suspenders).

    FastAPI exception handler maps this to HTTP 400 Bad Request.
    """


class InferenceError(TTSBaseError):
    """
    Raised when the f5-tts model raises an unexpected error during synthesis.

    Wraps low-level PyTorch / f5-tts exceptions so the route handler has
    a single exception type to handle for GPU-side failures.

    FastAPI exception handler maps this to HTTP 500 Internal Server Error.
    """
