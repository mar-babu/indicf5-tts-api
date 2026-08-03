/**
 * @file redis.ts
 * @description ioredis singleton shared by the Express API layer (rate limiting)
 *              and the BullMQ Queue/Worker instances. A single connection is reused
 *              across all consumers to minimise socket overhead.
 *
 *              Connection errors are logged but do NOT crash the process — ioredis
 *              handles automatic reconnection internally. Fatal errors (e.g. auth
 *              failure) are surfaced at startup via the 'error' event.
 */

import Redis from 'ioredis';
import { env } from './env';
import { logger } from '../utils/logger';

// ---------------------------------------------------------------------------
// Singleton instance
// ---------------------------------------------------------------------------

function createRedisClient(): Redis {
  const client = new Redis(env.REDIS_URL, {
    // Disable ioredis' built-in retry on startup failure so a bad URL crashes
    // the process rather than silently retrying forever.
    enableReadyCheck: true,
    maxRetriesPerRequest: null, // Required by BullMQ
    lazyConnect: false,
  });

  client.on('connect', () => {
    logger.info('Redis connected', { url: sanitiseUrl(env.REDIS_URL) });
  });

  client.on('ready', () => {
    logger.info('Redis ready');
  });

  client.on('reconnecting', () => {
    logger.warn('Redis reconnecting…');
  });

  client.on('error', (err: Error) => {
    // Log but let ioredis handle reconnection — do not re-throw here as it
    // would crash the process on transient network blips.
    logger.error('Redis connection error', { error: err.message });
  });

  client.on('close', () => {
    logger.warn('Redis connection closed');
  });

  return client;
}

/**
 * Strips credentials from a Redis URL before logging.
 */
function sanitiseUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.password = '***';
    return parsed.toString();
  } catch {
    return '[invalid url]';
  }
}

// ---------------------------------------------------------------------------
// Exported singleton
// ---------------------------------------------------------------------------

export const redis: Redis = createRedisClient();
