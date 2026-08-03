# API Service — Node.js / TypeScript

This is the main backend service for the TTS application. It handles user authentication, rate limiting, job queueing, and audio delivery. I chose Node.js and Express because they are incredibly efficient at handling high I/O concurrency and asynchronous jobs via BullMQ. 

### Development Approach (AI-Augmented)
This service was rapidly scaffolded and iteratively refined using AI coding assistants (Claude Sonnet 4.6, Opus 4.6, and Gemini Pro 3.1). AI tools were utilized to generate boilerplate, configure the BullMQ worker, and write the Vitest test suite, ensuring high code quality and rapid delivery.

---

## Stack

| | |
|--|--|
| Runtime | Node.js 20 LTS |
| Language | TypeScript 5 (strict mode) |
| Framework | Express 4 |
| Job Queue | BullMQ 5 + ioredis |
| Database | MongoDB 7 via Mongoose |
| Validation | Zod 3 |
| Logging | Winston |
| Testing | Vitest + Supertest |

---

## Prerequisites

- **Node.js 20+**
- **Redis** (running locally or accessible via URL)
- **MongoDB** (running locally or accessible via URL)

*(For Mac users wanting native performance, please see [MAC_SETUP.md](../MAC_SETUP.md) in the project root).*

---

## Setup

### With Docker (easiest — from project root)

```bash
cd ..   # go to project root
docker compose up --build
# api service starts on localhost:3000
```

### Local Dev (without Docker)

Requires Redis and MongoDB running locally (see Prerequisites above).

```bash
cd api
npm install
cp ../.env.example .env.local
```

Edit `.env.local`:
```env
NODE_ENV=development
PORT=3000
MONGO_URI=mongodb://localhost:27017/ttsdb
REDIS_URL=redis://localhost:6379
INFERENCE_URL=http://localhost:8001    # Python sidecar must be running
AUDIO_STORAGE_PATH=../storage
AUDIO_TTL_HOURS=24
ADMIN_SECRET=dev-admin-secret
WORKER_CONCURRENCY=1
RATE_LIMIT_REQUESTS_PER_HOUR=20
MAX_TEXT_LENGTH=1000
```

```bash
# Start with hot reload
npm run dev

# Server ready at http://localhost:3000
```

---

## Scripts

```bash
npm run dev          # ts-node-dev with hot reload
npm run build        # tsc → dist/
npm start            # node dist/server.js (production)
npm run typecheck    # tsc --noEmit (no output, just type errors)
npm run lint         # eslint src/
npm run format       # prettier --write src/
npm test             # vitest
npm run test:watch   # vitest --watch
npm run test:cover   # vitest --coverage
```

---

## Project Structure

```
src/
├── app.ts               Express app (middleware + routes, no listen)
├── server.ts            Entry: binds port, starts worker, graceful shutdown
│
├── config/
│   ├── env.ts           Parses + validates all env vars — crashes on missing
│   ├── db.ts            Mongoose connect / disconnect
│   └── redis.ts         ioredis singleton
│
├── middleware/
│   ├── auth.ts          x-api-key → req.user
│   ├── rateLimit.ts     Sliding window per user (Redis)
│   ├── validate.ts      Zod schema middleware factory
│   └── errorHandler.ts  Global error handler (last middleware)
│
├── models/
│   ├── User.ts          API key, rate limit config, active flag
│   └── Job.ts           Job lifecycle: pending → processing → completed/failed
│
├── routes/
│   ├── index.ts         Mount all routers under /api/v1/
│   ├── tts.ts           POST /tts/jobs, GET /tts/jobs/:id, GET /tts/jobs/:id/audio
│   ├── admin.ts         POST /admin/users
│   └── health.ts        GET /health
│
├── services/
│   ├── jobService.ts    submitTTSJob, getJob, listJobs
│   └── audioService.ts  streamAudio, audioExists, deleteAudio
│
├── workers/
│   └── ttsWorker.ts     BullMQ Worker — calls Python sidecar, writes audio file
│
├── schemas/
│   └── tts.schema.ts    Zod: TTSRequestSchema (text, Bengali validation)
│
├── exceptions/
│   └── AppError.ts      Custom error class with statusCode + code
│
├── utils/
│   ├── asyncHandler.ts  Wraps async route handlers, pipes errors to next()
│   ├── response.ts      sendSuccess() / sendError() helpers
│   └── logger.ts        Winston structured JSON logger
│
└── types/
    ├── express.d.ts     Augments Express Request: req.user → IUser
    └── index.ts         JobStatus enum, shared interfaces
```

---

## API Endpoints

### Public (requires `x-api-key` header)

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/v1/tts/jobs` | Submit TTS job |
| `GET` | `/api/v1/tts/jobs` | List your jobs (last 20) |
| `GET` | `/api/v1/tts/jobs/:id` | Poll job status |
| `GET` | `/api/v1/tts/jobs/:id/audio` | Download completed audio (WAV) |

### Admin (requires `x-admin-key` header)

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/v1/admin/users` | Create user + generate API key |

### Open

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/v1/health` | Service health (checks Mongo + Redis) |

---

## BullMQ Worker

The worker runs **inside the same Node.js process** as the API (started in `server.ts`). In production, this can be split into a separate container by importing `ttsWorker.ts` in a dedicated entry point.

**Key settings:**

```typescript
concurrency: 1          // Single GPU → 1 job at a time (prevents OOM)
                        // Increase to 2 only with multiple GPUs or MPS

limiter: {
  max: 10,
  duration: 60_000      // Max 10 jobs/min globally (GPU backpressure)
}

timeout: 120_000        // 2-minute hard kill per job
attempts: 2             // 1 retry on failure (exponential backoff: 5s)
```

**Job flow inside the worker:**

```
1. Update Job status → 'processing'
2. POST request.text → Python sidecar /synthesize
3. Receive audio bytes in arraybuffer
4. Write to storage/{userId}/{jobId}.wav
5. Update Job → 'completed' + audioPath + expiresAt
   (on error: → 'failed' or 'timeout' + errorMessage)
```

---

## Rate Limiting

Per-user sliding window using Redis sorted sets:

```
Key:   rate:{userId}
Score: timestamp (ms)
Value: unique request ID

On each request:
  ZREMRANGEBYSCORE (remove entries older than 1 hour)
  ZADD (add current timestamp)
  ZCARD (count entries in window)
  EXPIRE (reset TTL)

→ All 4 commands in one Redis pipeline (single round trip)
```

Default: **20 requests/hour per user**. Configurable via `RATE_LIMIT_REQUESTS_PER_HOUR`.

---

## Error Handling

All route errors funnel through a single global `errorHandler` middleware. Never return stack traces to clients in production.

| Error Type | Status | Logged |
|-----------|--------|--------|
| `AppError` | as set | 5xx only |
| Zod `ValidationError` | 400 | no |
| Mongoose `ValidationError` | 400 | no |
| `CastError` (bad ObjectId) | 400 | no |
| Unknown | 500 | yes (full stack) |

---

## Mongo Indexes

```typescript
// User
{ apiKey: 1 }  unique           // auth lookup

// Job
{ jobId: 1 }   unique           // poll by jobId
{ userId: 1, createdAt: -1 }    // list user's jobs
{ expiresAt: 1 } TTL=0          // auto-delete audio after expiry
```

---

## Testing

```bash
npm test
```

Test files live alongside source: `src/**/*.test.ts`

Coverage targets:

| File | What's tested |
|------|--------------|
| `middleware/auth.test.ts` | Missing key → 401, invalid key → 401, valid → passes |
| `middleware/rateLimit.test.ts` | Under limit → passes, over → 429 |
| `routes/tts.test.ts` | All happy paths + validation failures + isolation |
| `services/jobService.test.ts` | Job submission and status updates |

---

## Docker

```bash
# From project root
docker compose up api --build

# Build image only
docker build -t tts-api ./api
```

The Dockerfile uses a two-stage build:
- **Stage 1 (builder):** `node:20-alpine` — installs deps, compiles TypeScript
- **Stage 2 (production):** `node:20-alpine` — copies only `dist/` + `node_modules`

Final image is ~180MB.
