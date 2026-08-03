# IndicF5 TTS API

A production-ready Bengali Text-to-Speech backend service wrapping the [IndicF5](https://huggingface.co/ai4bharat/IndicF5) model. This project was built to demonstrate a robust architecture for handling heavy, GPU-bound AI models in a multi-user environment.

### Development Approach (AI-Augmented)
In alignment with modern development practices, this project was developed using a heavily AI-augmented workflow. I planned the architecture and handled the research phase using **Claude 4.6 Sonnet 4.6. The implementation was iteratively generated using **Antigravity's agentic workflow with Claude Sonnet 4.6 and Opus 4.6, and finalized using **Gemini Pro 3.1. This approach allowed me to rapidly scaffold a complex, microservice-based architecture with full test coverage and infrastructure-as-code in a matter of hours.

---

## Architecture

```
CLIENT (HTTP)
      │
      ▼
┌─────────────────────────────────────────────┐
│         Node.js / Express API  :3000         │
│  Auth · Validation · Rate Limit · Routing    │
└────────┬───────────────────────┬────────────┘
         │ BullMQ jobs           │ Mongoose
         ▼                       ▼
  ┌─────────────┐        ┌──────────────┐
  │  Redis :6379 │        │ MongoDB :27017│
  │  Job Queue   │        │ Users · Jobs  │
  └──────┬──────┘        └──────────────┘
         │
         │ Worker picks job (concurrency: 1)
         ▼
┌─────────────────────────────────────────────┐
│         BullMQ Worker (in api/ process)      │
│  HTTP POST → Python sidecar                  │
└─────────────────────┬───────────────────────┘
                      │ internal only
                      ▼
┌─────────────────────────────────────────────┐
│     Python FastAPI Sidecar  :8001            │
│  Loads IndicF5 once · GPU/MPS inference      │
│  NOT exposed to public internet              │
└─────────────────────────────────────────────┘
                      │
                      ▼
          storage/{userId}/{jobId}.wav
```

---

## Key Design Decisions

### Why Node.js + Python Sidecar?
IndicF5 is built on PyTorch — Python is non-negotiable for ML inference. However, Node.js handles HTTP concurrency, BullMQ job queuing, and MongoDB far better than FastAPI at scale. The sidecar pattern isolates GPU crashes from the API process: if inference OOMs, the API keeps running and marks the job as `failed`.

### Concurrency Strategy
TTS inference is slow (5–30s per request) and GPU-bound. A naive implementation blocks under concurrent load. This service uses a **submit → poll** async job pattern:

1. `POST /tts/jobs` enqueues immediately, returns `jobId` (202)
2. BullMQ Worker processes jobs with `concurrency: 1` (prevents GPU OOM on single GPU)
3. A global limiter caps throughput at 10 jobs/minute as a backpressure layer
4. Client polls `GET /tts/jobs/:id` until `completed` or `failed`

**Why not WebSocket/SSE?** TTS jobs take 5–30s — polling every 2s is acceptable UX. WebSocket adds complexity (connection management, reconnection) with no meaningful gain here.

### Rate Limiting
Redis sliding window (ZADD + ZREMRANGEBYSCORE + ZCARD in one pipeline). Chosen over token bucket because it is more accurate for bursty users and atomic in a single Redis round trip.

### Per-User Isolation
- Every MongoDB query filters by `userId` — users can never see or access each other's jobs
- Audio files stored at `storage/{userId}/{jobId}.wav` — namespace prevents path collision
- API key auth attaches `req.user` once; all downstream code uses `req.user._id`

### Trade-offs

| Decision | Chosen | Alternative | Reason |
|----------|--------|-------------|--------|
| Job pattern | Submit + Poll | WebSocket / SSE | TTS is slow; polling fits naturally, simpler to implement |
| Worker concurrency | 1 (GPU) / 2 (MPS) | Higher | OOM prevention on single accelerator |
| Rate limit algorithm | Sliding window | Token bucket | More accurate for bursty patterns; atomic in Redis |
| Audio storage | Local filesystem | S3 / GCS | Scope; abstracted behind `audioService` for easy swap |
| Auth | Static API key | JWT | Simpler for service-to-service; keys are long-lived |
| Python process | Separate sidecar | Native JS TTS | PyTorch ecosystem constraint; crash isolation |
| Job timeout | 2 minutes | Configurable | Prevents zombie jobs; configurable via env |

---

## Project Structure

```
indicf5-tts-api/
├── api/                    # Node.js / TypeScript service
│   ├── src/
│   │   ├── config/         # env, db, redis
│   │   ├── middleware/     # auth, rateLimit, validate, errorHandler
│   │   ├── models/         # User, Job (Mongoose)
│   │   ├── routes/         # tts, admin, health
│   │   ├── services/       # jobService, audioService
│   │   ├── workers/        # ttsWorker (BullMQ)
│   │   └── schemas/        # Zod validation schemas
│   ├── Dockerfile
│   └── README.md
│
├── inference/              # Python / FastAPI sidecar
│   ├── main.py             # FastAPI app + lifespan
│   ├── model.py            # IndicF5 singleton loader + inference
│   ├── schemas.py          # Pydantic v2 models
│   ├── config.py           # Env config (fail-fast)
│   ├── Dockerfile
│   └── README.md
│
├── storage/                # Generated audio (git-ignored)
├── docker-compose.yml      # CPU / dev environment
├── docker-compose.gpu.yml  # NVIDIA GPU override
├── .env.example
└── README.md               # ← you are here
```

---

## Prerequisites

The easiest and most reliable way to run this project across all operating systems (Windows, Linux, macOS) is using **Docker**.

- Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) or Docker Engine (v24+).
- Ensure Docker Compose v2 is installed (`docker compose version`).

*(For native local development without Docker, you will need Node.js 20+, Python 3.11, Redis, MongoDB, and system audio libraries like `libsndfile` and `ffmpeg`.)*

> **Mac Users:** If you are on an Apple Silicon Mac (M1/M2/M3), running the Python sidecar natively allows you to use Apple's **Metal Performance Shaders (MPS)** for massive GPU acceleration. Please see [MAC_SETUP.md](MAC_SETUP.md) for detailed instructions.

---

## Quick Start (Docker)

```bash
# 1. Clone
git clone https://github.com/mar-babu/indicf5-tts-api.git
cd indicf5-tts-api

# 2. Environment
# Copy the template to create your local .env file.
# NEVER commit your .env file to version control, as it contains secrets!
cp .env.example .env
# Edit .env — change ADMIN_SECRET at minimum

# 3. Start all services
docker compose up --build
# First run downloads the IndicF5 model (~4.6 GB).
# This is cached persistently in a Docker volume (`model_cache`),
# so it will never download again even if you rebuild the image!
# You will see: "✅ IndicF5 model loaded" when ready

# 4. Verify End-to-End
# Run the automated Python test script to generate a voice clip:
python3 test_tts_api.py
```

### Performance Note (GPU vs CPU)

When running via Docker, if you have an NVIDIA GPU, you can use the `docker-compose.gpu.yml` override to pass the GPU to the container:
```bash
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up --build
```
If you do not have a compatible GPU, the model will run on the CPU. CPU inference takes 60-120 seconds per job, whereas GPU inference takes 5-15 seconds. Mac M-Series users should consult [MAC_SETUP.md](MAC_SETUP.md) for native MPS acceleration.

---

## API Reference

All endpoints require `x-api-key` header (except admin and health).

### Create a User (Admin)

```bash
curl -X POST http://localhost:3000/api/v1/admin/users \
  -H "Content-Type: application/json" \
  -H "x-admin-key: your-admin-secret" \
  -d '{"name": "test-user"}'

# Response
{
  "success": true,
  "data": {
    "userId": "...",
    "name": "test-user",
    "apiKey": "sk-a1b2c3..."
  }
}
```

### Submit a TTS Job

```bash
curl -X POST http://localhost:3000/api/v1/tts/jobs \
  -H "Content-Type: application/json" \
  -H "x-api-key: sk-a1b2c3..." \
  -d '{"text": "আমি বাংলাদেশ ভালোবাসি"}'

# Response — 202 Accepted
{
  "jobId": "42",
  "status": "pending",
  "pollUrl": "/api/v1/tts/jobs/42"
}
```

### Poll Job Status

```bash
curl http://localhost:3000/api/v1/tts/jobs/42 \
  -H "x-api-key: sk-a1b2c3..."

# While processing
{ "jobId": "42", "status": "processing" }

# When complete
{
  "jobId": "42",
  "status": "completed",
  "downloadUrl": "/api/v1/tts/jobs/42/audio",
  "audioSize": 184320,
  "processingTimeMs": 8432,
  "expiresAt": "2025-01-02T10:00:00.000Z"
}
```

### Download Audio

```bash
curl http://localhost:3000/api/v1/tts/jobs/42/audio \
  -H "x-api-key: sk-a1b2c3..." \
  -o output.wav

# Play it
afplay output.wav        # macOS
# or open in VLC / any media player
```

### List My Jobs

```bash
curl http://localhost:3000/api/v1/tts/jobs \
  -H "x-api-key: sk-a1b2c3..."
```

---

## Error Reference

| Status | Code | Meaning |
|--------|------|---------|
| `400` | `VALIDATION_ERROR` | Invalid or missing input |
| `400` | `TEXT_TOO_LONG` | Text exceeds 1000 characters |
| `400` | `NO_BENGALI_TEXT` | Input contains no Bengali characters |
| `401` | `INVALID_API_KEY` | Missing or wrong API key |
| `404` | `JOB_NOT_FOUND` | Job doesn't exist or belongs to another user |
| `410` | `AUDIO_EXPIRED` | Audio file deleted after 24h TTL |
| `429` | `RATE_LIMIT_EXCEEDED` | Per-user hourly limit hit |
| `503` | `MODEL_NOT_READY` | Inference sidecar still loading |

---

## Job Lifecycle

```
POST /jobs
    │
    ▼
 pending  ──── worker picks up ────▶  processing
                                           │
                              ┌────────────┴────────────┐
                              ▼                         ▼
                          completed                  failed / timeout
                         (audio ready)            (errorMessage set)
```

Audio files auto-delete after `AUDIO_TTL_HOURS` (default: 24h) via MongoDB TTL index.

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | Node.js API port |
| `MONGO_URI` | `mongodb://mongo:27017/ttsdb` | MongoDB connection string |
| `REDIS_URL` | `redis://redis:6379` | Redis connection string |
| `INFERENCE_URL` | `http://inference:8001` | Python sidecar URL (internal) |
| `AUDIO_STORAGE_PATH` | `/app/storage` | Audio file output directory |
| `AUDIO_TTL_HOURS` | `24` | Auto-delete audio after N hours |
| `ADMIN_SECRET` | *(required)* | Admin endpoint key — change this |
| `WORKER_CONCURRENCY` | `1` | BullMQ worker concurrency (1 = single GPU safe) |
| `RATE_LIMIT_REQUESTS_PER_HOUR` | `20` | Per-user hourly request cap |
| `MAX_TEXT_LENGTH` | `1000` | Max input characters |
| `MODEL_CACHE_DIR` | `/app/model_cache` | HuggingFace model cache |

---

## Infrastructure Assumptions

- **Single GPU or Apple MPS** — `WORKER_CONCURRENCY=1` prevents OOM. Increase only with multiple GPUs.
- **Docker Engine 24+** and **Docker Compose v2** for `docker compose` syntax.
- **Persistent storage** — `storage/` directory must be writable. Mounted as volume in Docker.
- **Model download on first run** — IndicF5 is ~2–3 GB. Requires internet access on first start.
- **No GPU?** — Inference falls back to CPU automatically. Expect 60–120s per job instead of 5–15s.
- **MongoDB and Redis** — Provided via Docker Compose. For production, use managed services (Atlas, Upstash).

---

## Running Tests

```bash
# Node.js
cd api && npm test

# Python
cd inference && pytest -v
```
