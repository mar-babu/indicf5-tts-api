/**
 * @file auth.ts
 * @description API key authentication middleware.
 *              Extracts the key from the `x-api-key` header, validates it against
 *              MongoDB, and attaches the matched User document to req.user for
 *              downstream middleware and route handlers.
 *
 *              Must be mounted BEFORE rateLimit middleware (which reads req.user).
 */

import { NextFunction, Request, Response } from 'express';
import { UserModel } from '../models/User';
import { AppError } from '../exceptions/AppError';
import { logger } from '../utils/logger';

const API_KEY_HEADER = 'x-api-key';

/**
 * Express middleware that authenticates requests via a static API key.
 *
 * Flow:
 *  1. Read `x-api-key` header
 *  2. Look up a User with that key where isActive === true
 *  3. Attach the user to req.user
 *  4. Forward to next() on success, or next(AppError) on failure
 */
export const authenticate = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const apiKey = req.header(API_KEY_HEADER);

    if (!apiKey) {
      next(new AppError('Missing x-api-key header', 401, 'AUTH_KEY_MISSING'));
      return;
    }

    // .lean() is intentionally NOT used here because we attach the result to
    // req.user which is typed as IUser (a Mongoose Document). If we need to
    // call document methods downstream this keeps them available.
    const user = await UserModel.findOne({ apiKey, isActive: true });

    if (!user) {
      logger.warn('Authentication failed — invalid or inactive API key');
      next(new AppError('Invalid or inactive API key', 401, 'AUTH_KEY_INVALID'));
      return;
    }

    req.user = user;
    next();
  } catch (err: unknown) {
    next(err);
  }
};
