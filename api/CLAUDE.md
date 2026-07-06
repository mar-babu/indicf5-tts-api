# CLAUDE.md — api/ (Node.js / TypeScript)

> Read the root `../CLAUDE.md` first for system architecture, env vars, and shared rules.

---

## Stack

| Layer | Technology |
|-------|-----------|
| Runtime | Node.js 20 LTS |
| Language | TypeScript 5.x (strict mode) |
| Framework | Express 4.x |
| Queue | BullMQ 5.x |
| Cache / Queue broker | Redis 7 (via `ioredis`) |
| Database | MongoDB 7 (via `mongoose`) |
| Validation | Zod 3.x |
| HTTP client | Axios (worker → Python sidecar) |
| Logging | Winston (structured JSON) |
| Testing | Vitest + Supertest |
| Linter | ESLint (typescript-eslint) |
| Formatter | Prettier |

---

## Project Structure

```
api/
├── CLAUDE.md
├── package.json
├── tsconfig.json
├── .eslintrc.json
├── .prettierrc
├── Dockerfile
└── src/
    ├── app.ts               ← Express app setup (no listen here)
    ├── server.ts            ← Entry point: binds port, starts worker
    ├── config/
    │   ├── env.ts           ← Parse + validate all env vars at startup
    │   ├── db.ts            ← Mongoose connect
    │   └── redis.ts         ← ioredis singleton
    ├── middleware/
    │   ├── auth.ts          ← API key validation → attaches req.user
    │   ├── rateLimit.ts     ← Per-user sliding window (Redis ZADD)
    │   ├── validate.ts      ← Zod schema middleware factory
    │   └── errorHandler.ts  ← Global Express error handler
    ├── models/
    │   ├── User.ts          ← Mongoose schema + interface
    │   └── Job.ts           ← Mongoose schema + interface
    ├── routes/
    │   ├── index.ts         ← Mount all routers
    │   ├── tts.ts           ← /api/v1/tts/*
    │   ├── admin.ts         ← /api/v1/admin/*
    │   └── health.ts        ← /api/v1/health
    ├── services/
    │   ├── jobService.ts    ← submitJob, getJob, listJobs
    │   └── audioService.ts  ← saveAudio, streamAudio, deleteExpired
    ├── workers/
    │   └── ttsWorker.ts     ← BullMQ Worker definition
    ├── schemas/
    │   └── tts.schema.ts    ← Zod schemas (reused in routes + tests)
    └── types/
        ├── express.d.ts     ← Augment Request with req.user
        └── index.ts         ← Shared TypeScript types/interfaces
```

---

## TypeScript Rules

```json
// tsconfig.json must include
{
  "compilerOptions": {
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": true,
    "forceConsistentCasingInFileNames": true,
    "target": "ES2022",
    "module": "CommonJS",
    "outDir": "dist",
    "rootDir": "src",
    "esModuleInterop": true,
    "resolveJsonModule": true
  }
}
```

### Type Safety Rules
- `any` is **banned** — use `unknown` and narrow with type guards
- All function parameters and return types must be explicitly typed
- Use `interface` for object shapes, `type` for unions/intersections
- Mongoose models: define both `interface` (Document) and Schema — do not use `any` for doc types
- All async functions must return `Promise<T>` with explicit `T`

---

## Code Formatting

```json
// .prettierrc
{
  "semi": true,
  "singleQuote": true,
  "trailingComma": "all",
  "printWidth": 100,
  "tabWidth": 2,
  "arrowParens": "always"
}
```

```json
// .eslintrc.json key rules
{
  "rules": {
    "no-console": "warn",
    "no-unused-vars": "error",
    "@typescript-eslint/no-explicit-any": "error",
    "@typescript-eslint/explicit-function-return-type": "error",
    "@typescript-eslint/no-floating-promises": "error",
    "prefer-const": "error",
    "eqeqeq": ["error", "always"]
  }
}
```

---

## Naming Conventions

| Construct | Convention | Example |
|-----------|-----------|---------|
| Files | `camelCase.ts` | `jobService.ts` |
| Classes | `PascalCase` | `JobService` |
| Interfaces | `PascalCase` with `I` prefix | `IUser`, `IJob` |
| Types | `PascalCase` | `JobStatus` |
| Functions | `camelCase` verb+noun | `submitTTSJob`, `findJobById` |
| Variables | `camelCase` | `const audioPath` |
| Constants | `UPPER_SNAKE_CASE` | `MAX_TEXT_LENGTH` |
| Env vars | `UPPER_SNAKE_CASE` | `REDIS_URL` |
| Routes | `kebab-case` | `/api/v1/tts/jobs` |
| Mongoose models | `PascalCase` singular | `User`, `Job` |

---

## Clean Code Standards

### Functions
- **Single Responsibility** — one function does one thing
- **Max 30 lines** per function body — extract if longer
- **Max 3 parameters** — use an options object if more needed
- **No boolean flags as params** — use separate functions or enums
- **Early returns** over nested if/else

```typescript
// ✅ Good — early return, single responsibility
async function findJobForUser(jobId: string, userId: string): Promise<IJob | null> {
  if (!jobId || !userId) return null;
  return JobModel.findOne({ jobId, userId }).lean();
}

// ❌ Bad — nested, mixed concerns
async function getJob(jobId: string, userId: string, includeAudio: boolean) {
  if (jobId && userId) {
    const job = await JobModel.findOne({ jobId, userId });
    if (job) {
      if (includeAudio) { ... }
      return job;
    }
  }
}
```

### Error Handling
- All route handlers wrapped in `asyncHandler` utility (eliminates try/catch boilerplate)
- Custom `AppError` class extends `Error` with `statusCode` and `code`
- Global error handler in `middleware/errorHandler.ts` is the **single** place that formats error responses
- Never return raw error stack traces to the client

```typescript
// Custom error class pattern
export class AppError extends Error {
  constructor(
    public readonly message: string,
    public readonly statusCode: number,
    public readonly code: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

// Usage in services
throw new AppError('Text exceeds maximum length', 400, 'TEXT_TOO_LONG');
```

### Async Patterns
- Always `await` Promises — never fire-and-forget unless intentional and documented
- Use `Promise.all` for independent parallel operations
- Use Redis pipelines (`pipeline()`) for multiple Redis operations in one round trip
- Mongoose queries: always `.lean()` for read-only queries (returns plain objects, faster)

```typescript
// ✅ Good — pipeline for atomic Redis ops
const pipeline = redis.pipeline();
pipeline.zremrangebyscore(key, 0, now - WINDOW_MS);
pipeline.zadd(key, now, `${now}-${Math.random()}`);
pipeline.zcard(key);
pipeline.expire(key, 3600);
const results = await pipeline.exec();

// ✅ Good — lean() for reads
const jobs = await JobModel.find({ userId }).sort({ createdAt: -1 }).lean();
```

---

## Middleware Patterns

### Route Handler Pattern (always use asyncHandler)

```typescript
// utils/asyncHandler.ts
import { Request, Response, NextFunction } from 'express';

type AsyncFn = (req: Request, res: Response, next: NextFunction) => Promise<void>;

export const asyncHandler = (fn: AsyncFn) => (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  Promise.resolve(fn(req, res, next)).catch(next);
};
```

### Validation Middleware Pattern

```typescript
// Always validate with Zod at route level — never trust req.body directly
import { z } from 'zod';

export const TTSRequestSchema = z.object({
  text: z
    .string()
    .min(1, 'Text cannot be empty')
    .max(MAX_TEXT_LENGTH, `Text cannot exceed ${MAX_TEXT_LENGTH} characters`)
    .regex(/[\u0980-\u09FF]/, 'Text must contain Bengali characters'),
});

export type TTSRequest = z.infer<typeof TTSRequestSchema>;
```

### Request Augmentation (never use `req.user: any`)

```typescript
// types/express.d.ts
import { IUser } from '../models/User';

declare global {
  namespace Express {
    interface Request {
      user: IUser;
    }
  }
}
```

---

## BullMQ Patterns

### Queue Configuration

```typescript
// One Queue instance — import wherever needed (singleton)
export const ttsQueue = new Queue('tts', {
  connection: redis,
  defaultJobOptions: {
    attempts: 2,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { count: 100 },  // keep last 100 in Redis for debugging
    removeOnFail: { count: 50 },
    timeout: 120_000,                  // hard 2-min timeout
  },
});
```

### Worker Configuration

```typescript
const worker = new Worker<TTSJobData>('tts', processTTSJob, {
  connection: redis,
  concurrency: Number(env.WORKER_CONCURRENCY),  // from env — 1 for single GPU
  limiter: {
    max: 10,
    duration: 60_000,   // global: max 10 jobs/minute (GPU backpressure)
  },
});

// Always handle worker events
worker.on('completed', (job) => logger.info(`Job ${job.id} completed`));
worker.on('failed', (job, err) => logger.error(`Job ${job?.id} failed`, { error: err.message }));
worker.on('error', (err) => logger.error('Worker error', { error: err.message }));
```

---

## Logging

Use Winston with structured JSON output. Never use `console.log` in production code.

```typescript
// config/logger.ts
import winston from 'winston';

export const logger = winston.createLogger({
  level: process.env.LOG_LEVEL ?? 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json(),
  ),
  transports: [new winston.transports.Console()],
});

// Usage — always pass context as second arg
logger.info('Job submitted', { jobId, userId, textLength: text.length });
logger.error('Inference failed', { jobId, error: err.message });
// ⚠️ NEVER log: apiKey, inputText content in production
```

---

## MongoDB / Mongoose Standards

- Schema fields: always define `type`, `required`, `default` explicitly
- Always add indexes for fields used in `.find()` queries
- Use TTL index on `expiresAt` for automatic audio cleanup
- Use `lean()` on all read queries that don't need Mongoose document methods
- Transactions for multi-document writes that must be atomic

```typescript
// Index examples — must be defined in schema
JobSchema.index({ userId: 1, createdAt: -1 });          // list user jobs
JobSchema.index({ jobId: 1 }, { unique: true });          // poll by jobId
JobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 }); // auto-cleanup TTL
```

---

## Response Helpers

```typescript
// utils/response.ts — use these in every route handler
export const sendSuccess = <T>(res: Response, data: T, status = 200): void => {
  res.status(status).json({ success: true, data });
};

export const sendError = (res: Response, message: string, code: string, status: number): void => {
  res.status(status).json({ success: false, error: message, code });
};
```

---

## Testing Standards

- Unit tests: `src/**/*.test.ts` — test services and middleware in isolation
- Integration tests: `src/**/*.integration.test.ts` — test routes with real Mongo/Redis (use testcontainers)
- Every route must have: happy path, auth failure (401), validation failure (400), not-found (404)
- Mock external calls (Python sidecar): use `vitest` mock or `nock`

```typescript
// Test file naming: same name as source + .test.ts
// jobService.ts → jobService.test.ts
// tts.ts (route) → tts.test.ts
```

---

## File Header Comment (all source files)

```typescript
/**
 * @file jobService.ts
 * @description BullMQ job lifecycle management — submit, query, cancel TTS jobs.
 *              Handles per-user isolation and status synchronization with MongoDB.
 */
```

---

## Dockerfile (api/)

```dockerfile
FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-alpine AS production
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY package*.json ./
EXPOSE 3000
CMD ["node", "dist/server.js"]
```

---

## Commands Reference

```bash
# Install dependencies
npm install

# Dev (with hot reload)
npm run dev

# Type check
npm run typecheck

# Lint
npm run lint

# Format
npm run format

# Test
npm run test

# Build
npm run build

# Start production
npm start
```
