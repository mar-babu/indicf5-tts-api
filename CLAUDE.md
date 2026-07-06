# CLAUDE.md — Root (Shared Context)

## Project Identity

**Project:** IndicF5 TTS API Service  
**Assessment for:** As-Sunnah Foundation — Full-Stack Developer (AI-Workflow Focused)  
**Purpose:** Production-grade backend wrapping the [IndicF5](https://huggingface.co/ai4bharat/IndicF5) Bengali TTS model with multi-user access, job queuing, and concurrency control.

---

## Repository Layout

```
indicf5-tts-api/
├── CLAUDE.md                  ← you are here (shared context)
├── api/                       ← Node.js/TypeScript Express service
│   ├── CLAUDE.md              ← Node.js-specific rules
│   └── src/
├── inference/                 ← Python FastAPI sidecar (GPU inference)
│   ├── CLAUDE.md              ← Python-specific rules
│   └── *.py
├── storage/                   ← Generated audio files (git-ignored)
├── docker-compose.yml         ← CPU dev environment
├── docker-compose.gpu.yml     ← GPU override for production
└── README.md
```

---

## System Architecture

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

### Service Communication Rules
- Node.js worker → Python sidecar via **internal HTTP only** (`http://inference:8001`)
- Python sidecar is **never exposed to public internet** — no external port binding
- Audio files are served by Node.js directly via `fs.createReadStream` — Python never serves files
- Redis is shared state between API and Worker (same process in dev, separable in prod)

---

## Docker Services

| Service     | Image              | Port (internal) | Port (host) |
|-------------|---------------------|-----------------|-------------|
| `mongo`     | mongo:7             | 27017           | —           |
| `redis`     | redis:7-alpine      | 6379            | —           |
| `inference` | ./inference         | 8001            | —           |
| `api`       | ./api               | 3000            | 3000        |

---

## Environment Variables (Shared Reference)

All env vars must be defined in `.env` at repo root. Never hardcode secrets.

```env
# Node.js API
NODE_ENV=development
PORT=3000
MONGO_URI=mongodb://mongo:27017/ttsdb
REDIS_URL=redis://redis:6379
INFERENCE_URL=http://inference:8001
AUDIO_STORAGE_PATH=/app/storage
AUDIO_TTL_HOURS=24
ADMIN_SECRET=change-me-in-production
WORKER_CONCURRENCY=1
RATE_LIMIT_REQUESTS_PER_HOUR=20
MAX_TEXT_LENGTH=1000

# Python Inference
MODEL_CACHE_DIR=/app/model_cache
DEFAULT_REF_AUDIO=ref_audio/default_bn.wav
DEFAULT_REF_TEXT=আমি বাংলায় কথা বলি।
MAX_INFERENCE_TIMEOUT=110
LOG_LEVEL=INFO
```

---

## API Contract (Both Services Must Honour)

### Public API (Node.js exposes)

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/v1/tts/jobs` | Submit TTS job → returns `jobId` |
| `GET`  | `/api/v1/tts/jobs/:id` | Poll job status |
| `GET`  | `/api/v1/tts/jobs/:id/audio` | Download completed audio |
| `GET`  | `/api/v1/tts/jobs` | List user's own jobs |
| `POST` | `/api/v1/admin/users` | Create user + API key |
| `GET`  | `/api/v1/health` | Health check |

### Internal API (Python exposes to Node worker only)

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/synthesize` | Run TTS inference |
| `GET`  | `/health` | Sidecar health |

---

## Standard Response Envelope

All Node.js API responses follow this shape:

```json
// Success
{ "success": true, "data": { ... } }

// Error
{ "success": false, "error": "Human-readable message", "code": "MACHINE_CODE" }

// Async Job Created (202)
{ "jobId": "uuid", "status": "pending", "pollUrl": "/api/v1/tts/jobs/uuid" }
```

---

## Job Lifecycle

```
pending → processing → completed
                    ↘ failed
                    ↘ timeout
```

- `pending` — queued in Redis, not yet picked by worker  
- `processing` — worker has started inference  
- `completed` — audio written to disk, downloadUrl available  
- `failed` — inference error, `errorMessage` populated  
- `timeout` — exceeded `MAX_INFERENCE_TIMEOUT` (treated separately from failed for observability)

---

## Cross-Cutting Rules (Both Apps)

1. **Never log sensitive data** — no API keys, no user text in production logs
2. **All I/O is async** — no blocking calls on the event loop / main thread
3. **Fail fast, fail loudly** — missing env vars must crash at startup, not at runtime
4. **Input sanitized at entry point** — both services validate independently (belt + suspenders)
5. **No silent catch blocks** — every `catch` must either re-throw or log + return structured error
6. **Per-user isolation** — audio stored under `storage/{userId}/`, queries always filter by `userId`
7. **Health checks are mandatory** — both services expose `/health` returning `{"status":"ok"}`
8. **Secrets via env only** — `.env` is git-ignored, `.env.example` is committed

---

## Git Conventions

- Branch: `feat/<scope>`, `fix/<scope>`, `chore/<scope>`  
- Commit: `<type>(scope): short message` — e.g. `feat(worker): add BullMQ concurrency limiter`  
- PR must include: what changed, why, trade-offs considered  
- Never commit: `.env`, `storage/`, `model_cache/`, `__pycache__/`, `node_modules/`

---

## Trade-Off Decisions (Document in README)

| Decision | Chosen | Alternative | Reason |
|----------|--------|-------------|--------|
| Job pattern | Submit+Poll | WebSocket | Simpler; TTS is slow so polling fits naturally |
| Worker concurrency | 1 (GPU) | 2+ | Single GPU → OOM risk with parallel inference |
| Rate limit algo | Sliding window (Redis ZADD) | Token bucket | More accurate for bursty users |
| Audio storage | Local filesystem | S3 | Scope; abstracted via `audioService` for easy swap |
| Python sidecar | Separate FastAPI process | Native JS | PyTorch ecosystem is Python-only |
| Auth | Static API key | JWT | Simpler for service-to-service; keys are long-lived |
