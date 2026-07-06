# IndicF5 TTS API

> Production-grade Bengali Text-to-Speech API wrapping the [IndicF5](https://huggingface.co/ai4bharat/IndicF5) model with multi-user access, job queuing, and GPU concurrency control.

---

## Architecture

```
CLIENT (HTTP)
    │
    ▼
[Node.js API :3000]   ← Auth, Rate Limit, Validation, Job Submission, Polling
    │           │
    │ BullMQ    │ Mongoose
    ▼           ▼
[Redis :6379]  [MongoDB :27017]
    │
    │ Worker picks job
    ▼
[BullMQ Worker]  ← lives inside the api/ process
    │
    │ HTTP POST /synthesize
    ▼
[Python FastAPI :8001]  ← loads IndicF5 once, GPU inference
    │
    ▼
  audio bytes → saved to /storage/{userId}/{jobId}.wav
```

The Python sidecar is **never exposed to the public internet** — only the Node.js worker can reach it over the internal Docker bridge network (`http://inference:8001`). Audio files are served by Node.js via `fs.createReadStream`; Python never serves files.

---

## Quick Start

### Prerequisites

- Docker + Docker Compose v2
- For GPU: NVIDIA Container Toolkit ([install guide](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/install-guide.html))

### 1. Configure environment

```bash
cp api/.env.example .env
# Edit .env — set ADMIN_SECRET, MONGO_URI, REDIS_URL, etc.
```

### 2. CPU / Development

```bash
docker compose up --build
```

### 3. GPU / Production

```bash
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up --build
```

> **Note on first boot:** The inference sidecar downloads the IndicF5 checkpoint from Hugging Face (~2 GB) on first startup. The model is cached in the `model_cache/` directory (not committed to git). Subsequent starts are fast.

---

## API Usage

All endpoints require the `x-api-key` header with a valid API key.

### Create a user (admin only)

```bash
curl -X POST http://localhost:3000/api/v1/admin/users \
  -H "x-admin-key: your-admin-secret" \
  -H "Content-Type: application/json" \
  -d '{"name": "Test User"}'
```

Response:
```json
{
  "success": true,
  "data": {
    "userId": "64a1b2c3d4e5f6a7b8c9d0e1",
    "name": "Test User",
    "apiKey": "sk-a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0"
  }
}
```

### Submit a TTS job

```bash
curl -X POST http://localhost:3000/api/v1/tts/jobs \
  -H "x-api-key: sk-your-api-key" \
  -H "Content-Type: application/json" \
  -d '{"text": "আমি বাংলায় কথা বলি।"}'
```

Response (HTTP 202):
```json
{
  "jobId": "job-uuid-here",
  "status": "pending",
  "pollUrl": "/api/v1/tts/jobs/job-uuid-here"
}
```

### Poll job status

```bash
curl http://localhost:3000/api/v1/tts/jobs/job-uuid-here \
  -H "x-api-key: sk-your-api-key"
```

Response (completed):
```json
{
  "success": true,
  "data": {
    "jobId": "job-uuid-here",
    "status": "completed",
    "createdAt": "2024-01-01T00:00:00.000Z",
    "updatedAt": "2024-01-01T00:00:15.000Z",
    "processingTimeMs": 14823,
    "downloadUrl": "/api/v1/tts/jobs/job-uuid-here/audio",
    "audioSize": 245760,
    "expiresAt": "2024-01-02T00:00:15.000Z"
  }
}
```

### Download audio

```bash
curl http://localhost:3000/api/v1/tts/jobs/job-uuid-here/audio \
  -H "x-api-key: sk-your-api-key" \
  --output output.wav
```

### List your jobs

```bash
curl http://localhost:3000/api/v1/tts/jobs \
  -H "x-api-key: sk-your-api-key"
```

---

## Concurrency Model

### BullMQ worker concurrency = 1

The BullMQ worker runs inside the Node.js process with `concurrency: 1`. This is **intentional and load-bearing**:

- IndicF5 loads the entire model into GPU VRAM at startup
- Running two inference calls simultaneously on a single GPU causes VRAM exhaustion (OOM kill)
- Serial processing ensures predictable memory usage regardless of request volume
- The queue absorbs bursts — jobs wait in Redis rather than crashing the sidecar

### Sliding window rate limiting

Each user's request rate is enforced using a **Redis sliding window** (`ZADD` + `ZREMRANGEBYSCORE`). This is more accurate than a fixed token bucket because:

- It measures _exactly_ how many requests occurred in the last `N` seconds
- A user who sends 20 requests at :00 and nothing else is unblocked by :01, not :59
- All operations execute in a single Redis pipeline (atomic, O(log N))

### Submit + Poll pattern

TTS synthesis takes 5–60 seconds. WebSockets would add significant infrastructure complexity for limited benefit. The submit-then-poll pattern matches the job lifecycle naturally:

1. `POST /jobs` → immediate `202 Accepted` with `jobId`
2. Client polls `GET /jobs/:id` every 2–5 seconds
3. Once `status: "completed"`, client fetches `GET /jobs/:id/audio`
4. Audio files expire after `AUDIO_TTL_HOURS` (default 24h) — `expiresAt` is included in the status response

---

## Trade-Offs

| Decision | Chosen | Alternative | Reason |
|----------|--------|-------------|--------|
| Job pattern | Submit + Poll | WebSocket | Simpler; TTS is slow so polling fits naturally |
| Worker concurrency | 1 (GPU) | 2+ | Single GPU → OOM risk with parallel inference |
| Rate limit algorithm | Sliding window (Redis ZADD) | Token bucket | More accurate for bursty users |
| Audio storage | Local filesystem | S3 | Scope; abstracted via `audioService` for easy swap |
| Python sidecar | Separate FastAPI process | Native JS | PyTorch ecosystem is Python-only |
| Auth | Static API key | JWT | Simpler for service-to-service; keys are long-lived |

---

## Project Structure

```
indicf5-tts-api/
├── CLAUDE.md                    ← Shared architecture context
├── docker-compose.yml           ← CPU / dev environment
├── docker-compose.gpu.yml       ← GPU production override
├── README.md
├── api/                         ← Node.js / TypeScript Express service
│   ├── CLAUDE.md
│   ├── Dockerfile
│   ├── package.json
│   └── src/
│       ├── config/              ← env, db, redis
│       ├── middleware/          ← auth, rateLimit, validate, errorHandler
│       ├── models/              ← User, Job (Mongoose)
│       ├── routes/              ← tts, admin, health
│       ├── schemas/             ← Zod validation schemas
│       ├── services/            ← jobService, audioService
│       ├── workers/             ← ttsWorker (BullMQ)
│       ├── app.ts
│       └── server.ts
└── inference/                   ← Python FastAPI GPU sidecar
    ├── CLAUDE.md
    ├── Dockerfile
    ├── requirements.txt
    ├── main.py                  ← FastAPI app + lifespan
    ├── routes.py                ← /synthesize, /health
    ├── model.py                 ← IndicF5 singleton
    ├── schemas.py               ← Pydantic v2 models
    ├── config.py                ← Env var parsing
    ├── audio_utils.py           ← WAV byte conversion
    ├── exceptions.py            ← Custom exception hierarchy
    └── logger.py                ← Structured JSON logger
```

---

## Development (without Docker)

### Node.js API

```bash
# Requires: MongoDB + Redis running locally (brew services start mongodb-community redis)
cd api
npm install
npm run dev
```

### Python Inference

```bash
cd inference
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
uvicorn main:app --host 0.0.0.0 --port 8001 --reload
```

### Code Quality

```bash
# Node.js
npm run typecheck   # tsc --noEmit
npm run lint        # ESLint
npm run format      # Prettier

# Python
black .
isort .
flake8 .
mypy .
pytest -v
```
