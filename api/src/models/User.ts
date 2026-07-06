/**
 * @file User.ts
 * @description Mongoose schema and model for API users.
 *              Each user receives an auto-generated API key on creation.
 *              The apiKey field is the sole authentication credential — stored
 *              hashed in a future iteration; plain for this phase per project scope.
 */

import { Document, Model, Schema, Types, model } from 'mongoose';
import crypto from 'crypto';

// ---------------------------------------------------------------------------
// Interface
// ---------------------------------------------------------------------------

export interface IUser extends Document {
  _id: Types.ObjectId;
  name: string;
  apiKey: string;
  rateLimit: {
    requestsPerHour: number;
  };
  isActive: boolean;
  createdAt: Date;
}

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

const UserSchema = new Schema<IUser, Model<IUser>>(
  {
    name: {
      type: String,
      required: [true, 'User name is required'],
      trim: true,
    },
    apiKey: {
      type: String,
      required: true,
      unique: true,
      // Default: "sk-" prefix + 24 random hex bytes (48 hex chars) = 51-char key
      default: (): string => `sk-${crypto.randomBytes(24).toString('hex')}`,
    },
    rateLimit: {
      requestsPerHour: {
        type: Number,
        required: true,
        default: 20,
        min: [1, 'requestsPerHour must be at least 1'],
      },
    },
    isActive: {
      type: Boolean,
      required: true,
      default: true,
    },
  },
  {
    // Adds createdAt and updatedAt automatically
    timestamps: { createdAt: true, updatedAt: false },
    // Return plain virtuals in toJSON so _id is serialised as a string
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

// ---------------------------------------------------------------------------
// Indexes
// ---------------------------------------------------------------------------

// Primary lookup path: validate incoming API key
UserSchema.index({ apiKey: 1 }, { unique: true });

// Soft-delete guard: filter out inactive users efficiently
UserSchema.index({ isActive: 1 });

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export const UserModel: Model<IUser> = model<IUser>('User', UserSchema);
