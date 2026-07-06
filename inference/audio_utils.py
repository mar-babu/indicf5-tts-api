"""
audio_utils.py — WAV audio post-processing utilities.

Kept separate from model.py so audio helpers can be imported and tested
independently without loading the ML model or its heavy dependencies.
"""

import io

import numpy as np
import soundfile as sf


def wav_array_to_bytes(wav: np.ndarray, sample_rate: int) -> bytes:
    """
    Convert a numpy WAV array to raw WAV bytes without writing to disk.

    Uses an in-memory BytesIO buffer so no temporary files are created on
    the filesystem — important for a GPU inference process where disk I/O
    is a latency bottleneck.

    Args:
        wav:         NumPy array of audio samples (shape: [samples] or [samples, channels]).
        sample_rate: Sample rate in Hz (e.g. 24000 for IndicF5 output).

    Returns:
        Raw bytes of a valid WAV file, ready to stream directly to the client.

    Raises:
        ValueError:  If wav is empty or sample_rate is non-positive.
        RuntimeError: If soundfile fails to encode the buffer.
    """
    if wav.size == 0:
        raise ValueError("wav array is empty — nothing to encode.")
    if sample_rate <= 0:
        raise ValueError(f"sample_rate must be positive, got {sample_rate}.")

    buffer = io.BytesIO()
    sf.write(buffer, wav, sample_rate, format="WAV")
    buffer.seek(0)
    return buffer.read()
