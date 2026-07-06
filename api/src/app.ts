/**
 * @file app.ts
 * @description Express application setup — middleware registration, route mounting,
 *              and global error handler. Does NOT call listen() — that responsibility
 *              belongs to server.ts so the app is testable with Supertest.
 */

import express, { Application } from 'express';

export function createApp(): Application {
  const app = express();

  // ---------------------------------------------------------------------------
  // Body parsing
  // ---------------------------------------------------------------------------
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false }));

  // ---------------------------------------------------------------------------
  // Health check (available before auth — load balancers need unauthenticated access)
  // ---------------------------------------------------------------------------
  app.get('/api/v1/health', (_req, res) => {
    res.json({
      status: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    });
  });

  // ---------------------------------------------------------------------------
  // Routes — will be mounted here in later phases
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Global error handler — will be added in middleware phase
  // ---------------------------------------------------------------------------

  return app;
}
