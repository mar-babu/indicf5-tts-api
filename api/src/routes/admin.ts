/**
 * @file admin.ts
 * @description Admin-only routes. Authentication here uses the ADMIN_SECRET env var
 *              from the x-admin-key header rather than the user API key — separate
 *              credential so the admin surface is completely isolated from user traffic.
 */

import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';
import { validate } from '../middleware/validate';
import { AppError } from '../exceptions/AppError';
import { UserModel } from '../models/User';
import { env } from '../config/env';

const router = Router();

// ---------------------------------------------------------------------------
// Admin authentication middleware (local to this router)
// ---------------------------------------------------------------------------

function adminAuth(req: Request, _res: Response, next: NextFunction): void {
  const key = req.header('x-admin-key');

  if (!key) {
    next(new AppError('Missing x-admin-key header', 401, 'ADMIN_KEY_MISSING'));
    return;
  }

  if (key !== env.ADMIN_SECRET) {
    next(new AppError('Invalid admin key', 403, 'ADMIN_KEY_INVALID'));
    return;
  }

  next();
}

router.use(adminAuth);

// ---------------------------------------------------------------------------
// POST /users — Create a new API user
// ---------------------------------------------------------------------------

const CreateUserSchema = z.object({
  name: z
    .string()
    .min(1, 'Name cannot be empty')
    .max(100, 'Name cannot exceed 100 characters')
    .trim(),
  requestsPerHour: z.number().int().min(1).max(10_000).optional(),
});

router.post(
  '/users',
  validate(CreateUserSchema),
  asyncHandler(async (req, res) => {
    const { name, requestsPerHour } = req.body as z.infer<typeof CreateUserSchema>;

    const user = await UserModel.create({
      name,
      rateLimit: {
        requestsPerHour: requestsPerHour ?? env.RATE_LIMIT_REQUESTS_PER_HOUR,
      },
    });

    sendSuccess(
      res,
      {
        userId: user._id.toString(),
        name: user.name,
        apiKey: user.apiKey,
        rateLimit: user.rateLimit,
        createdAt: user.createdAt,
      },
      201,
    );
  }),
);

export { router as adminRouter };
