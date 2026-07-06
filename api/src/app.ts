/**
 * @file app.ts
 * @description Express application setup — middleware registration, route mounting,
 *              and global error handler. Does NOT call listen() — that responsibility
 *              belongs to server.ts so the app is testable with Supertest.
 */

import express, { Application, Request, Response } from 'express';
import { apiRouter } from './routes';
import { errorHandler } from './middleware/errorHandler';

export function createApp(): Application {
  const app = express();

  // ---------------------------------------------------------------------------
  // Body parsing
  // ---------------------------------------------------------------------------
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false }));

  // ---------------------------------------------------------------------------
  // API routes
  // ---------------------------------------------------------------------------
  app.use('/api/v1', apiRouter);

  // ---------------------------------------------------------------------------
  // 404 catch-all — must be after all real routes
  // ---------------------------------------------------------------------------
  app.use((_req: Request, res: Response) => {
    res.status(404).json({
      success: false,
      error: 'Route not found',
      code: 'NOT_FOUND',
    });
  });

  // ---------------------------------------------------------------------------
  // Global error handler — must be last (4-param signature)
  // ---------------------------------------------------------------------------
  app.use(errorHandler);

  return app;
}
