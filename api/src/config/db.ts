/**
 * @file db.ts
 * @description Mongoose connection management.
 *              connectDB() is called once at server startup; disconnectDB() is used
 *              in graceful-shutdown and test teardown. All connection lifecycle events
 *              are logged via the shared Winston logger.
 */

import mongoose from 'mongoose';
import { env } from './env';
import { logger } from '../utils/logger';

// ---------------------------------------------------------------------------
// Event listeners — registered once when the module is first imported
// ---------------------------------------------------------------------------

mongoose.connection.on('connected', () => {
  logger.info('MongoDB connected', { uri: sanitiseUri(env.MONGO_URI) });
});

mongoose.connection.on('disconnected', () => {
  logger.warn('MongoDB disconnected');
});

mongoose.connection.on('reconnected', () => {
  logger.info('MongoDB reconnected');
});

mongoose.connection.on('error', (err: Error) => {
  logger.error('MongoDB connection error', { error: err.message });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Strips credentials from a MongoDB URI before logging so passwords are never
 * written to log files.
 */
function sanitiseUri(uri: string): string {
  try {
    const parsed = new URL(uri);
    parsed.password = '***';
    parsed.username = parsed.username ? '***' : '';
    return parsed.toString();
  } catch {
    return '[invalid uri]';
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Opens a Mongoose connection to MongoDB. Idempotent — safe to call multiple
 * times (Mongoose ignores subsequent calls when already connected).
 */
export async function connectDB(): Promise<void> {
  await mongoose.connect(env.MONGO_URI, {
    // Recommended settings for production reliability
    serverSelectionTimeoutMS: 5_000,
    socketTimeoutMS: 45_000,
  });
}

/**
 * Closes the Mongoose connection. Called during graceful shutdown and in
 * test teardown to avoid open handles.
 */
export async function disconnectDB(): Promise<void> {
  await mongoose.disconnect();
  logger.info('MongoDB connection closed');
}
