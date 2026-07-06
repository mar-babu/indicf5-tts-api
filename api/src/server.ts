/**
 * @file server.ts
 * @description Entry point — boots the Express server, connects to MongoDB and Redis,
 *              and starts the BullMQ worker. Handles graceful shutdown on SIGTERM/SIGINT.
 */

import { env } from './config/env';
import { connectDB, disconnectDB } from './config/db';
import { redis } from './config/redis';
import { logger } from './utils/logger';
import { createApp } from './app';
import { ttsWorker } from './workers/ttsWorker';

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

async function bootstrap(): Promise<void> {
  // 1. Connect to MongoDB
  await connectDB();
  logger.info('MongoDB ready');

  // 2. Verify Redis is reachable (ioredis auto-connects, but we ping to fail fast)
  await redis.ping();
  logger.info('Redis ready');

  // 3. Create Express app and bind port
  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info(`API server listening on port ${env.PORT}`, {
      env: env.NODE_ENV,
      port: env.PORT,
      workerConcurrency: env.WORKER_CONCURRENCY,
    });
  });

  // ---------------------------------------------------------------------------
  // Graceful shutdown
  // ---------------------------------------------------------------------------

  const shutdown = async (signal: string): Promise<void> => {
    logger.info(`${signal} received — shutting down gracefully`);

    server.close(() => {
      logger.info('HTTP server closed');
    });

    // Stop BullMQ worker from picking up new jobs
    await ttsWorker.close();
    logger.info('Worker closed');

    await redis.quit();
    logger.info('Redis connection closed');

    await disconnectDB();

    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  // Catch unhandled rejections so the process doesn't silently swallow errors
  process.on('unhandledRejection', (reason: unknown) => {
    logger.error('Unhandled rejection', {
      error: reason instanceof Error ? reason.message : String(reason),
    });
  });

  process.on('uncaughtException', (err: Error) => {
    logger.error('Uncaught exception — shutting down', { error: err.message });
    process.exit(1);
  });
}

bootstrap().catch((err: unknown) => {
  // eslint-disable-next-line no-console
  console.error('Fatal: failed to start server', err);
  process.exit(1);
});
