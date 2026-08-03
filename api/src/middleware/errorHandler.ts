/**
 * @file errorHandler.ts
 * @description Global Express error handler — the SINGLE place that formats error
 *              responses into the standard envelope: { success: false, error, code }.
 *              Handles operational AppErrors, Zod validation errors, Mongoose
 *              validation errors, and unexpected crashes.
 *
 *              Must be registered LAST in the middleware chain (after all routes).
 */

import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { Error as MongooseError } from 'mongoose';
import { AppError } from '../exceptions/AppError';
import { logger } from '../utils/logger';
import { env } from '../config/env';

/**
 * Flattens a ZodError into a human-readable array of issue strings.
 */
function formatZodErrors(error: ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
    return `${path}${issue.message}`;
  });
}

/**
 * Flattens a Mongoose ValidationError into a human-readable array of field errors.
 */
function formatMongooseErrors(error: MongooseError.ValidationError): string[] {
  return Object.values(error.errors).map((e) => e.message);
}

/**
 * Global error handler.
 *
 * Express identifies this as an error handler by its 4-parameter signature — the
 * underscore-prefixed `_next` parameter must remain even though it is unused.
 */
export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  // -----------------------------------------------------------------
  // 1. AppError — known operational errors (4xx, occasionally 5xx)
  // -----------------------------------------------------------------
  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      logger.error(err.message, { code: err.code, statusCode: err.statusCode });
    }

    res.status(err.statusCode).json({
      success: false,
      error: err.message,
      code: err.code,
    });
    return;
  }

  // -----------------------------------------------------------------
  // 2. ZodError — request body / query validation failures
  // -----------------------------------------------------------------
  if (err instanceof ZodError) {
    const messages = formatZodErrors(err);

    res.status(400).json({
      success: false,
      error: messages.join('; '),
      code: 'VALIDATION_ERROR',
    });
    return;
  }

  // -----------------------------------------------------------------
  // 3. Mongoose ValidationError — schema-level validation failures
  // -----------------------------------------------------------------
  if (err instanceof MongooseError.ValidationError) {
    const messages = formatMongooseErrors(err);

    res.status(400).json({
      success: false,
      error: messages.join('; '),
      code: 'VALIDATION_ERROR',
    });
    return;
  }

  // -----------------------------------------------------------------
  // 4. Unknown / unexpected error — always 500
  // -----------------------------------------------------------------
  const message = err instanceof Error ? err.message : 'An unexpected error occurred';
  const stack = err instanceof Error ? err.stack : undefined;

  logger.error('Unhandled error', { error: message, stack });

  res.status(500).json({
    success: false,
    error: env.NODE_ENV === 'production' ? 'Internal server error' : message,
    code: 'INTERNAL_ERROR',
    // Only include the stack in non-production environments for debugging
    ...(env.NODE_ENV !== 'production' && stack ? { stack } : {}),
  });
}
