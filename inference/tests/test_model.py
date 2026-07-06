import pytest
from unittest.mock import patch, MagicMock
from pathlib import Path
from exceptions import ModelNotLoadedError, InvalidInputError

from model import synthesize_audio, _model, _model_lock

@pytest.fixture(autouse=True)
def reset_model_state():
    """Ensure the singleton model state is reset before each test."""
    import model
    with model._model_lock:
        model._model = None
    yield
    with model._model_lock:
        model._model = None

def test_synthesize_audio_model_not_loaded():
    """synthesize_audio raises ModelNotLoadedError if model is not loaded."""
    with pytest.raises(ModelNotLoadedError, match="Model is not loaded"):
        synthesize_audio("আমি", "fake.wav", "ref")

def test_synthesize_audio_empty_text():
    """synthesize_audio raises InvalidInputError if text is empty after stripping."""
    import model
    with model._model_lock:
        model._model = object()  # mock loaded state

    with pytest.raises(InvalidInputError, match="Input text is empty"):
        synthesize_audio("   \n   ", "fake.wav", "ref")

def test_synthesize_audio_missing_ref_audio():
    """synthesize_audio raises FileNotFoundError if ref_audio_path doesn't exist."""
    import model
    with model._model_lock:
        model._model = object()  # mock loaded state

    with pytest.raises(FileNotFoundError, match="not found"):
        synthesize_audio("আমি", "/nonexistent/path/to/ref.wav", "ref")
