/**
 * @file auth.test.ts
 * @description Unit tests for the authenticate middleware.
 *              MongoDB is mocked via vi.mock so no real DB connection is needed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

// ---------------------------------------------------------------------------
// Mock Mongoose UserModel before importing the middleware under test
// ---------------------------------------------------------------------------

vi.mock('../models/User', () => ({
  UserModel: {
    findOne: vi.fn(),
  },
}));

vi.mock('../utils/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { authenticate } from './auth';
import { UserModel } from '../models/User';
import { AppError } from '../exceptions/AppError';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function buildReq(headers: Record<string, string> = {}): Partial<Request> {
  return {
    header: (name: string) => headers[name.toLowerCase()],
  };
}

function buildRes(): Partial<Response> {
  return {};
}

function buildNext(): NextFunction {
  return vi.fn();
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('authenticate middleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 when x-api-key header is missing', async () => {
    const req = buildReq({}) as Request;
    const res = buildRes() as Response;
    const next = buildNext();

    await authenticate(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(err).toBeInstanceOf(AppError);
    expect(err.statusCode).toBe(401);
    expect(err.code).toBe('AUTH_KEY_MISSING');
  });

  it('returns 401 when API key is not found in database', async () => {
    vi.mocked(UserModel.findOne).mockResolvedValueOnce(null);

    const req = buildReq({ 'x-api-key': 'sk-invalid-key' }) as Request;
    const res = buildRes() as Response;
    const next = buildNext();

    await authenticate(req, res, next);

    expect(UserModel.findOne).toHaveBeenCalledWith({ apiKey: 'sk-invalid-key', isActive: true });
    expect(next).toHaveBeenCalledOnce();
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(err).toBeInstanceOf(AppError);
    expect(err.statusCode).toBe(401);
    expect(err.code).toBe('AUTH_KEY_INVALID');
  });

  it('attaches user to req.user and calls next() on valid key', async () => {
    const fakeUser = { _id: 'user-id-123', name: 'Test User', apiKey: 'sk-valid', isActive: true };
    vi.mocked(UserModel.findOne).mockResolvedValueOnce(fakeUser as never);

    const req = buildReq({ 'x-api-key': 'sk-valid' }) as Request;
    const res = buildRes() as Response;
    const next = buildNext();

    await authenticate(req, res, next);

    expect((req as Request & { user: unknown }).user).toBe(fakeUser);
    expect(next).toHaveBeenCalledOnce();
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(err).toBeUndefined();
  });
});
