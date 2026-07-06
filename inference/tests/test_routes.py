import pytest
from fastapi.testclient import TestClient
from unittest.mock import patch

from main import app

client = TestClient(app)

@pytest.fixture(autouse=True)
def reset_model_state():
    """Ensure the singleton model state is reset before each test."""
    import model
    with model._model_lock:
        model._model = None
    yield
    with model._model_lock:
        model._model = None


def test_health_model_not_loaded():
    """GET /health returns status ok, model_loaded=False when not loaded."""
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "model_loaded": False}


def test_health_model_loaded():
    """GET /health returns status ok, model_loaded=True when loaded."""
    import model
    with model._model_lock:
        model._model = object()  # mock loaded state

    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "model_loaded": True}


def test_synthesize_empty_text():
    """POST /synthesize returns 422 for empty text (Pydantic validation)."""
    response = client.post("/synthesize", json={"text": ""})
    assert response.status_code == 422


def test_synthesize_non_bengali_text():
    """POST /synthesize returns 422 for non-Bengali text (Pydantic validation)."""
    # The prompt expects 400 or 422. Pydantic ValueErrors become 422.
    response = client.post("/synthesize", json={"text": "Hello English"})
    assert response.status_code == 422


def test_synthesize_text_too_long():
    """POST /synthesize returns 422 for text exceeding config.max_text_length."""
    import config
    long_text = "আমি" * (config.config.max_text_length // 3 + 1)
    response = client.post("/synthesize", json={"text": long_text})
    assert response.status_code == 422


def test_synthesize_model_not_loaded():
    """POST /synthesize returns 503 if the model is not loaded yet."""
    response = client.post("/synthesize", json={"text": "আমি বাংলায় কথা বলি।"})
    assert response.status_code == 503
    assert response.json()["code"] == "MODEL_NOT_READY"


@patch("routes.synthesize_audio")
def test_synthesize_valid_bengali_text(mock_synthesize_audio):
    """POST /synthesize returns 200 audio/wav for valid request."""
    import model
    with model._model_lock:
        model._model = object()  # mock loaded state

    mock_synthesize_audio.return_value = b"fake-wav-bytes"

    response = client.post("/synthesize", json={"text": "আমি বাংলায় কথা বলি।"})
    
    assert response.status_code == 200
    assert response.headers["content-type"] == "audio/wav"
    assert response.content == b"fake-wav-bytes"
    mock_synthesize_audio.assert_called_once()
