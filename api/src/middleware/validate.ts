/**
 * @file validate.ts
 * @description Generic Zod validation middleware factory.
 *              Accepts any Zod schema and returns Express middleware that parses
 *              req.body against it. On success the parsed (and potentially transformed)
 *              data is written back to req.body. On failure a 400 error with flattened
 *              Zod issue messages is forwarded to the global error handler.
 */

import { NextFunction, Request, Response } from 'express';
import { ZodSchema, ZodError } from 'zod';

/**
 * Returns Express middleware that validates req.body against the given Zod schema.
 *
 * Usage:
 *   router.post('/jobs', validate(TTSRequestSchema), asyncHandler(handler));
 *
 * @param schema - Any Zod schema (z.object, z.string, etc.)
 */
export function validate<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      // safeParse returns { success, data?, error? } without throwing
      const result = schema.safeParse(req.body);

      if (!result.success) {
        // Forward the raw ZodError — errorHandler.ts knows how to format it
        next(result.error);
        return;
      }

      // Overwrite req.body with the parsed output so downstream handlers
      // receive defaults, coercions, and transforms applied by the schema.
      req.body = result.data;
      next();
    } catch (err: unknown) {
      next(err);
    }
  };
}
