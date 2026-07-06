/**
 * @file express.d.ts
 * @description Express Request augmentation — attaches authenticated user to req.user.
 *              Import IUser from the Mongoose model so the type is always in sync with
 *              the database schema. Never use `req.user: any`.
 */

import { IUser } from '../../models/User';

declare global {
  namespace Express {
    interface Request {
      user: IUser;
    }
  }
}
