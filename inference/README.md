# Inference Service — Python / FastAPI

This is the internal FastAPI sidecar responsible for running the [IndicF5](https://huggingface.co/ai4bharat/IndicF5) model. It receives synchronous TTS inference requests from the Node.js worker and returns the generated audio.

> ⚠️ This service is **not exposed to the public internet**. It is only reachable by the Node.js API via internal Docker network (or `localhost` in local dev).

### Development Approach (AI-Augmented)
This Python service was built utilizing an AI-augmented workflow (Claude Sonnet 4.6, Opus 4.6, Gemini 3.1 Pro) to accelerate boilerplate generation, Pydantic v2 schema design, and `pytest` creation. AI tools were also used to quickly structure the model singleton and thread-safe loading logic.

---

## Stack

| | |
|--|--|
| Runtime | Python 3.11+ |
| Framework | FastAPI 0.111+ |
| ASGI Server | Uvicorn |
| ML Framework | PyTorch 2.x |
| TTS Engine | f5-tts (IndicF5 checkpoint from ai4bharat) |
| Validation | Pydantic v2 |
| Audio I/O | soundfile + numpy |
| Model Hub | huggingface_hub |

---

## Hardware Acceleration

- **NVIDIA GPU**: Supported natively via CUDA. Ensure Docker is running with the NVIDIA runtime if using containers.
- **Apple Silicon (M1/M2/M3)**: Supported natively via MPS. You must run the sidecar *outside* of Docker to use MPS. See [MAC_SETUP.md](../MAC_SETUP.md) for full instructions.
- **CPU**: Supported but significantly slower (60-120 seconds vs 5-15 seconds).

---

## Prerequisites (Local Development)

*(Skip this if you are using Docker)*

- **Python 3.11+**
- **System Audio Libraries**: Required by `soundfile`. (e.g., `libsndfile`, `ffmpeg`).

---

## Setup

### With Docker (from project root)

```bash
docker compose up inference --build
# Service available at http://localhost:8001 (internal only)
```

### Local Dev (recommended on M2 for MPS acceleration)

```bash
cd inference

# Create virtual environment
python3.11 -m venv .venv
source .venv/bin/activate
# You should see (.venv) in your terminal prompt

# Upgrade pip first
pip install --upgrade pip

# Install dependencies
pip install -r requirements.txt
# This will download PyTorch for Apple Silicon automatically
# Total: ~2–3 GB (PyTorch + model weights)
```

**Environment:**

```bash
cp ../.env.example .env.local
```

Edit `.env.local`:
```env
MODEL_CACHE_DIR=./model_cache
DEFAULT_REF_AUDIO=ref_audio/default_bn.wav
DEFAULT_REF_TEXT=আমি বাংলায় কথা বলি।
MAX_TEXT_LENGTH=1000
LOG_LEVEL=INFO
PYTORCH_ENABLE_MPS_FALLBACK=1
```

# Start server
uvicorn main:app --host 0.0.0.0 --port 8001 --reload
```

First startup downloads IndicF5 from HuggingFace (~2–3 GB). You will see:

```
INFO: Downloading IndicF5 checkpoint...
INFO: IndicF5 model loaded successfully.
INFO: Application startup complete.
```

---

## Project Structure

```
inference/
├── main.py           FastAPI app, lifespan startup/shutdown, exception handlers
├── model.py          IndicF5 singleton: load_model(), synthesize_audio()
├── schemas.py        Pydantic v2 request/response models
├── config.py         Env var parsing — crashes on startup if required vars missing
├── audio_utils.py    WAV array → bytes (in-memory, no temp files)
├── exceptions.py     Custom exceptions: ModelNotLoadedError, InferenceError, etc.
├── logger.py         Structured JSON logger
│
├── requirements.txt      Production dependencies (pinned)
├── requirements-dev.txt  Dev/test dependencies
├── Dockerfile
├── pyproject.toml        Black + isort + mypy config
├── .flake8
│
└── ref_audio/
    └── default_bn.wav    Default Bengali reference voice (committed to git)
```

---

## API (Internal)

Only the Node.js worker calls these endpoints.

### `POST /synthesize`

Runs TTS inference. **Synchronous — blocks until audio is ready.**

```json
// Request body
{
  "text": "আমি বাংলাদেশ ভালোবাসি",
  "ref_audio_b64": null,
  "ref_text": null
}
```

- `text` — Bengali text, 1–1000 chars, must contain Bengali unicode (U+0980–U+09FF)
- `ref_audio_b64` — optional Base64-encoded WAV for custom voice cloning
- `ref_text` — transcript of reference audio (required if `ref_audio_b64` provided)

**Response:** `200 OK` with `Content-Type: audio/wav` body (raw WAV bytes)

**Error responses:**
```json
// 400 — invalid input
{ "error": "Text must contain Bengali characters", "code": "INVALID_INPUT" }

// 503 — model still loading
{ "error": "Model not ready", "code": "MODEL_NOT_READY" }

// 500 — inference failed
{ "error": "Inference failed: ...", "code": "INFERENCE_ERROR" }
```

### `GET /health`

```json
{ "status": "ok", "model_loaded": true }
```

Returns `model_loaded: false` during the startup model download phase. Node.js worker checks this before submitting jobs.

---

## Model: IndicF5

IndicF5 is built on top of [F5-TTS](https://github.com/SWivid/F5-TTS), fine-tuned by AI4Bharat specifically for Bengali.

**How inference works:**

```
Bengali text  +  Reference audio (WAV)  +  Reference transcript
                          │
                    F5-TTS flow matching
                          │
                    Generated WAV (numpy array)
                          │
                    In-memory → bytes (no disk I/O in sidecar)
                          │
                    Returned as audio/wav response
```

**Reference audio:** The model requires a short reference clip (3–10 seconds) to match speaking style. A default Bengali reference (`ref_audio/default_bn.wav`) is included. Users can optionally supply their own via `ref_audio_b64`.

---

## Async / Sync Design

FastAPI is async; IndicF5 inference is synchronous and GPU-bound. Bridged with `run_in_executor`:

```python
# ✅ Correct — offloads blocking work to thread pool
audio_bytes = await asyncio.get_event_loop().run_in_executor(
    None, synthesize_audio, text, ref_audio_path, ref_text
)

# ❌ Wrong — would block the entire event loop
audio_bytes = synthesize_audio(text, ref_audio_path, ref_text)
```

`--workers 1` in Uvicorn is intentional: one process = one GPU occupancy. Multiple workers would cause GPU memory conflicts.

---

## Model Singleton

The model is loaded **once at startup** via FastAPI's `lifespan` context manager and kept in memory for all requests. Loading on every request would take 30–60s per call.

```python
_model = None           # module-level singleton
_model_lock = threading.Lock()   # thread-safe init guard

# Loaded once in lifespan startup event
# Reused for all subsequent /synthesize calls
```

---

## Running Tests

```bash
# Activate venv first
source .venv/bin/activate

# Install dev deps
pip install -r requirements-dev.txt

# Run tests
pytest -v

# With coverage
pytest --cov=. --cov-report=term-missing
```

Test files in `tests/`:

| File | What's tested |
|------|--------------|
| `test_routes.py` | `/health`, `/synthesize` happy + error paths |
| `test_model.py` | `synthesize_audio` guards: no model, empty text, missing file |
| `test_schemas.py` | Bengali validation, length limits, base64 ref audio |

---

## Code Quality

```bash
# Format
black .
isort .

# Lint
flake8 .

# Type check
mypy .

# All at once (before committing)
black . && isort . && flake8 . && mypy .
```

All files must pass `mypy --strict`. No `Any` types without explicit justification.

---

## Troubleshooting

**`ImportError: libsndfile not found`**
Ensure your OS has the `libsndfile` package installed.
```bash
# If installed but still failing:
pip uninstall soundfile && pip install soundfile
```

**`HfHubHTTPError: 401 Unauthorized`**
```bash
# IndicF5 is public — no auth needed. If this happens:
huggingface-cli logout
# Then retry — sometimes stale tokens cause this
```

**Model download stuck / slow**
```
IndicF5 is ~2–3 GB. On a slow connection this takes 10–30 minutes.
The download resumes automatically if interrupted.
Cache is at: ./model_cache (or MODEL_CACHE_DIR env var)
```

**`OSError: [Errno 98] Address already in use` on port 8001**
```bash
lsof -ti:8001 | xargs kill -9
```
