/**
 * @file asyncHandler.ts
 * @description Express async route-handler wrapper.
 *              Eliminates repetitive try/catch boilerplate in every route by
 *              catching rejected Promises and forwarding them to Express's next()
 *              so they reach the global error handler in middleware/errorHandler.ts.
 *
 * Usage:
 *   router.get('/jobs/:id', asyncHandler(async (req, res) => {
 *     const job = await jobService.findJobById(req.params.id, req.user._id);
 *     sendSuccess(res, job);
 *   }));
 */

import { NextFunction, Request, Response } from 'express';

type AsyncFn = (req: Request, res: Response, next: NextFunction) => Promise<void>;

/**
 * Wraps an async Express handler so that any thrown error or rejected promise
 * is automatically forwarded to next() instead of crashing the process.
 */
export const asyncHandler =
  (fn: AsyncFn) =>
  (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
