/**
 * @file env.ts
 * @description Parses and validates all environment variables at process startup.
 *              Missing or invalid required vars cause an immediate crash — never silently
 *              fall through to runtime. The exported `env` object is frozen to prevent
 *              mutation anywhere in the codebase.
 */

import 'dotenv/config';

// ---------------------------------------------------------------------------
// Typed config shape
// ---------------------------------------------------------------------------

interface Config {
  // Runtime
  readonly NODE_ENV: 'development' | 'production' | 'test';
  readonly PORT: number;

  // Services
  readonly MONGO_URI: string;
  readonly REDIS_URL: string;
  readonly INFERENCE_URL: string;

  // Audio storage
  readonly AUDIO_STORAGE_PATH: string;
  readonly AUDIO_TTL_HOURS: number;

  // Security
  readonly ADMIN_SECRET: string;

  // Worker
  readonly WORKER_CONCURRENCY: number;

  // Rate limiting
  readonly RATE_LIMIT_REQUESTS_PER_HOUR: number;

  // Validation
  readonly MAX_TEXT_LENGTH: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function requireString(key: string): string {
  const value = process.env[key];
  if (value === undefined || value.trim() === '') {
    throw new Error(`[env] Missing required environment variable: ${key}`);
  }
  return value.trim();
}

function requireInt(key: string): number {
  const raw = requireString(key);
  const parsed = parseInt(raw, 10);
  if (Number.isNaN(parsed)) {
    throw new Error(`[env] Environment variable ${key} must be an integer, got: "${raw}"`);
  }
  return parsed;
}

function requireNodeEnv(): Config['NODE_ENV'] {
  const raw = requireString('NODE_ENV');
  const allowed: Config['NODE_ENV'][] = ['development', 'production', 'test'];
  if (!allowed.includes(raw as Config['NODE_ENV'])) {
    throw new Error(`[env] NODE_ENV must be one of ${allowed.join(', ')}, got: "${raw}"`);
  }
  return raw as Config['NODE_ENV'];
}

// ---------------------------------------------------------------------------
// Parse — runs once at module load time (fail-fast)
// ---------------------------------------------------------------------------

function parseEnv(): Config {
  const nodeEnv = requireNodeEnv();
  const adminSecret = requireString('ADMIN_SECRET');

  if (nodeEnv === 'production' && adminSecret === 'change-me-in-production') {
    throw new Error(
      '[env] ADMIN_SECRET cannot be the default value ("change-me-in-production") in production mode.',
    );
  }

  return {
    NODE_ENV: nodeEnv,
    PORT: requireInt('PORT'),

    MONGO_URI: requireString('MONGO_URI'),
    REDIS_URL: requireString('REDIS_URL'),
    INFERENCE_URL: requireString('INFERENCE_URL'),

    AUDIO_STORAGE_PATH: requireString('AUDIO_STORAGE_PATH'),
    AUDIO_TTL_HOURS: requireInt('AUDIO_TTL_HOURS'),

    ADMIN_SECRET: adminSecret,

    WORKER_CONCURRENCY: requireInt('WORKER_CONCURRENCY'),

    RATE_LIMIT_REQUESTS_PER_HOUR: requireInt('RATE_LIMIT_REQUESTS_PER_HOUR'),

    MAX_TEXT_LENGTH: requireInt('MAX_TEXT_LENGTH'),
  };
}

// ---------------------------------------------------------------------------
// Exported singleton — frozen so no module can mutate env at runtime
// ---------------------------------------------------------------------------

export const env: Readonly<Config> = Object.freeze(parseEnv());
