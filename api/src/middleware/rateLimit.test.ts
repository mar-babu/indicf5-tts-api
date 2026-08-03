/**
 * @file rateLimit.test.ts
 * @description Unit tests for the perUserRateLimit middleware.
 *              Redis pipeline is mocked so no real Redis connection is needed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';

// ---------------------------------------------------------------------------
// Mock dependencies before importing the middleware under test
// ---------------------------------------------------------------------------

const mockPipelineExec = vi.fn();
const mockPipeline = {
  zremrangebyscore: vi.fn().mockReturnThis(),
  zadd: vi.fn().mockReturnThis(),
  zcard: vi.fn().mockReturnThis(),
  expire: vi.fn().mockReturnThis(),
  exec: mockPipelineExec,
};

vi.mock('../config/redis', () => ({
  redis: { pipeline: vi.fn(() => mockPipeline) },
}));

vi.mock('../config/env', () => ({
  env: { RATE_LIMIT_REQUESTS_PER_HOUR: 20 },
}));

vi.mock('../utils/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { perUserRateLimit } from './rateLimit';
import { AppError } from '../exceptions/AppError';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function buildReqWithUser(userId = new Types.ObjectId()): Partial<Request> {
  return {
    user: {
      _id: userId,
      rateLimit: { requestsPerHour: 20 },
    } as unknown as Request['user'],
  };
}

function buildRes(): Partial<Response> {
  return {
    setHeader: vi.fn(),
  };
}

function buildNext(): NextFunction {
  return vi.fn();
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('perUserRateLimit middleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls next() without error when under the rate limit', async () => {
    // zcard returns 5 — well under the limit of 20
    mockPipelineExec.mockResolvedValueOnce([
      [null, 3],  // zremrangebyscore
      [null, 1],  // zadd
      [null, 5],  // zcard ← request count
      [null, 1],  // expire
    ]);

    const req = buildReqWithUser() as Request;
    const res = buildRes() as Response;
    const next = buildNext();

    await perUserRateLimit()(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(err).toBeUndefined();
  });

  it('returns 429 with retryAfter header when over the rate limit', async () => {
    // zcard returns 21 — over the default limit of 20
    mockPipelineExec.mockResolvedValueOnce([
      [null, 0],   // zremrangebyscore
      [null, 1],   // zadd
      [null, 21],  // zcard ← over limit
      [null, 1],   // expire
    ]);

    const req = buildReqWithUser() as Request;
    const res = buildRes() as Response;
    const next = buildNext();

    await perUserRateLimit()(req, res, next);

    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', expect.any(Number));
    expect(next).toHaveBeenCalledOnce();
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(err).toBeInstanceOf(AppError);
    expect(err.statusCode).toBe(429);
    expect(err.code).toBe('RATE_LIMIT_EXCEEDED');
  });

  it('returns 503 when Redis pipeline returns null', async () => {
    mockPipelineExec.mockResolvedValueOnce(null);

    const req = buildReqWithUser() as Request;
    const res = buildRes() as Response;
    const next = buildNext();

    await perUserRateLimit()(req, res, next);

    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(err).toBeInstanceOf(AppError);
    expect(err.statusCode).toBe(503);
  });
});
