"""
main.py — FastAPI application entry point.

Responsibilities:
  1. Load the IndicF5 model at startup via the lifespan context manager.
  2. Register exception handlers that return the standard error envelope.
  3. Mount the API router from routes.py.

This service is internal-only — never exposed to the public internet.
Swagger/ReDoc are disabled in production since the only consumer is
the Node.js BullMQ worker calling POST /synthesize over the Docker network.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from config import config
from exceptions import InferenceError, InvalidInputError, ModelNotLoadedError
from logger import setup_logger
from model import load_model
from routes import router

# ---------------------------------------------------------------------------
# Logger — must be configured before any other module emits log messages
# ---------------------------------------------------------------------------

setup_logger(config.log_level)
logger = logging.getLogger("inference")


# ---------------------------------------------------------------------------
# Lifespan — model loading at startup, cleanup at shutdown
# ---------------------------------------------------------------------------


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """
    Load the IndicF5 model into GPU memory before the server accepts requests.

    load_model() is synchronous (downloads weights, initialises PyTorch) so
    we offload it to the thread pool via run_in_executor to avoid blocking
    the async event loop during startup.
    """
    logger.info("Starting up — loading IndicF5 model...")
    loop = asyncio.get_event_loop()
    await loop.run_in_executor(None, load_model, config.model_cache_dir)
    logger.info("Startup complete — model is ready for inference.")
    yield
    logger.info("Shutting down.")


# ---------------------------------------------------------------------------
# Application
# ---------------------------------------------------------------------------

app = FastAPI(
    title="IndicF5 TTS Inference Sidecar",
    description="Internal-only service. Not exposed to public internet.",
    version="1.0.0",
    lifespan=lifespan,
    docs_url=None,   # Disabled — internal service, no external consumers
    redoc_url=None,
)

app.include_router(router)


# ---------------------------------------------------------------------------
# Exception handlers — every application error returns { error, code }
# ---------------------------------------------------------------------------


@app.exception_handler(InvalidInputError)
async def invalid_input_handler(_request: Request, exc: InvalidInputError) -> JSONResponse:
    """HTTP 400 — request body failed semantic validation."""
    return JSONResponse(
        status_code=400,
        content={"error": str(exc), "code": "INVALID_INPUT"},
    )


@app.exception_handler(ModelNotLoadedError)
async def model_not_loaded_handler(_request: Request, exc: ModelNotLoadedError) -> JSONResponse:
    """HTTP 503 — model is still loading or failed to load at startup."""
    return JSONResponse(
        status_code=503,
        content={"error": str(exc), "code": "MODEL_NOT_READY"},
    )


@app.exception_handler(InferenceError)
async def inference_error_handler(_request: Request, exc: InferenceError) -> JSONResponse:
    """HTTP 500 — f5-tts / PyTorch raised an unexpected error during synthesis."""
    logger.error("Inference error: %s", exc)
    return JSONResponse(
        status_code=500,
        content={"error": str(exc), "code": "INFERENCE_FAILED"},
    )


@app.exception_handler(Exception)
async def generic_error_handler(_request: Request, exc: Exception) -> JSONResponse:
    """
    HTTP 500 — catch-all for truly unexpected errors.

    Logs the full exception for debugging but returns a generic message
    to the caller so internal details are not leaked over the wire.
    """
    logger.exception("Unhandled exception: %s", exc)
    return JSONResponse(
        status_code=500,
        content={"error": "Internal server error", "code": "INTERNAL_ERROR"},
    )
