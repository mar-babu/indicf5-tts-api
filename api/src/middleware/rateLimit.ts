/**
 * @file rateLimit.ts
 * @description Per-user sliding window rate limiter backed by Redis ZADD.
 *              Uses a Redis pipeline for atomic multi-command execution in a single
 *              round trip: ZREMRANGEBYSCORE → ZADD → ZCARD → EXPIRE.
 *
 *              Must be mounted AFTER auth middleware so req.user is available.
 *
 *              The sliding window approach (vs. fixed window) prevents burst-at-boundary
 *              exploits where a user sends N requests at the end of one window and N more
 *              at the start of the next.
 */

import { NextFunction, Request, Response } from 'express';
import { redis } from '../config/redis';
import { AppError } from '../exceptions/AppError';
import { env } from '../config/env';
import { logger } from '../utils/logger';

const KEY_PREFIX = 'rate:';
const WINDOW_MS = 60 * 60 * 1000; // 1 hour in milliseconds

/**
 * Factory that returns Express middleware enforcing per-user rate limits.
 *
 * @param requestsPerHour - Override for the limit. When omitted the middleware
 *                          reads the user's own `rateLimit.requestsPerHour` field
 *                          (falling back to the global env default).
 */
export function perUserRateLimit(requestsPerHour?: number) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId: string = req.user._id.toString();
      const limit = requestsPerHour ?? req.user.rateLimit.requestsPerHour ?? env.RATE_LIMIT_REQUESTS_PER_HOUR;
      const now = Date.now();
      const windowStart = now - WINDOW_MS;
      const key = `${KEY_PREFIX}${userId}`;

      // Atomic pipeline — single round trip
      const pipeline = redis.pipeline();
      pipeline.zremrangebyscore(key, 0, windowStart);                 // Prune expired entries
      pipeline.zadd(key, now, `${now}-${Math.random().toString(36)}`); // Add current request
      pipeline.zcard(key);                                             // Count requests in window
      pipeline.expire(key, 3600);                                      // TTL = 1 hour (safety net)
      const results = await pipeline.exec();

      // pipeline.exec() returns an array of [error, result] tuples.
      // zcard is the 3rd command (index 2).
      if (!results) {
        next(new AppError('Rate limiter unavailable', 503, 'RATE_LIMIT_ERROR'));
        return;
      }

      const zcardResult = results[2];
      if (!zcardResult) {
        next(new AppError('Rate limiter unavailable', 503, 'RATE_LIMIT_ERROR'));
        return;
      }

      const [zcardErr, requestCount] = zcardResult;
      if (zcardErr) {
        logger.error('Redis ZCARD error in rate limiter', { error: zcardErr.message });
        next(new AppError('Rate limiter unavailable', 503, 'RATE_LIMIT_ERROR'));
        return;
      }

      const count = requestCount as number;

      // Set informational headers on every response
      res.setHeader('X-RateLimit-Limit', limit);
      res.setHeader('X-RateLimit-Remaining', Math.max(0, limit - count));
      res.setHeader('X-RateLimit-Reset', Math.ceil((now + WINDOW_MS) / 1000));

      if (count > limit) {
        const retryAfterSeconds = Math.ceil(WINDOW_MS / 1000);
        res.setHeader('Retry-After', retryAfterSeconds);

        logger.warn('Rate limit exceeded', { userId, count, limit });
        next(
          new AppError(
            `Rate limit exceeded. Maximum ${limit} requests per hour.`,
            429,
            'RATE_LIMIT_EXCEEDED',
          ),
        );
        return;
      }

      next();
    } catch (err: unknown) {
      next(err);
    }
  };
}
