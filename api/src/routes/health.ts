/**
 * @file health.ts
 * @description Health check route — returns live status of MongoDB and Redis.
 *              Unauthenticated so load balancers and orchestrators can probe freely.
 *              Individual service failures are reported in the response body rather
 *              than causing a non-200 status, so the API process itself stays reachable.
 */

import { Router } from 'express';
import mongoose from 'mongoose';
import { redis } from '../config/redis';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';
import { HealthResponse } from '../types';

const router = Router();

// ---------------------------------------------------------------------------
// GET /health
// ---------------------------------------------------------------------------

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const mongoStatus = checkMongo();
    const redisStatus = await checkRedis();

    const payload: HealthResponse = {
      status: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      services: {
        mongo: mongoStatus,
        redis: redisStatus,
      },
    };

    sendSuccess(res, payload);
  }),
);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function checkMongo(): 'ok' | 'error' {
  // readyState: 0 = disconnected, 1 = connected, 2 = connecting, 3 = disconnecting
  return mongoose.connection.readyState === mongoose.ConnectionStates.connected ? 'ok' : 'error';
}

async function checkRedis(): Promise<'ok' | 'error'> {
  try {
    await redis.ping();
    return 'ok';
  } catch {
    return 'error';
  }
}

export { router as healthRouter };
