"""
logger.py — Structured JSON logging setup for the inference sidecar.

All modules obtain their logger via:
    import logging
    logger = logging.getLogger("inference")

Never use print() for application output — always use the logger.
⚠️  Never log the raw input text or API keys in production.
"""

import logging
import sys


def setup_logger(level: str = "INFO") -> logging.Logger:
    """
    Configure the root 'inference' logger with structured JSON output to stdout.

    Args:
        level: Logging level string — DEBUG | INFO | WARNING | ERROR | CRITICAL.

    Returns:
        The configured 'inference' logger instance.
    """
    log_format = (
        '{"time": "%(asctime)s", "level": "%(levelname)s",'
        ' "module": "%(module)s", "msg": "%(message)s"}'
    )

    logging.basicConfig(
        level=level.upper(),
        format=log_format,
        stream=sys.stdout,
        force=True,  # Override any root-logger config set by imported libraries
    )

    inference_logger = logging.getLogger("inference")
    inference_logger.setLevel(level.upper())

    return inference_logger


# ---------------------------------------------------------------------------
# Module-level logger — used by modules that import logger directly
# ---------------------------------------------------------------------------

logger: logging.Logger = logging.getLogger("inference")
