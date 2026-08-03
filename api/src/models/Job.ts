/**
 * @file Job.ts
 * @description Mongoose schema and model for TTS synthesis jobs.
 *              Tracks the full lifecycle from pending → processing → completed/failed/timeout.
 *              Per-user isolation is enforced at query level (always filter by userId).
 *              TTL index on expiresAt drives automatic audio cleanup without a cron job.
 */

import { Document, Model, Schema, Types, model } from 'mongoose';
import { JobStatus } from '../types';
import { env } from '../config/env';

// ---------------------------------------------------------------------------
// Interface
// ---------------------------------------------------------------------------

export interface IJob extends Document {
  /** UUID string assigned at job submission — matches BullMQ job ID */
  jobId: string;
  /** Reference to the User who submitted this job */
  userId: Types.ObjectId;
  /** Current state in the job lifecycle state machine */
  status: JobStatus;
  /** Original text submitted for synthesis (stored for debugging; never logged in prod) */
  inputText: string;
  /** Absolute filesystem path to the generated .wav file (set on completion) */
  audioPath?: string;
  /** Size of the generated audio file in bytes (set on completion) */
  audioSize?: number;
  /** Human-readable error description (set on failure or timeout) */
  errorMessage?: string;
  /** Wall-clock time taken for the Python inference call in milliseconds */
  processingTimeMs?: number;
  createdAt: Date;
  updatedAt: Date;
  /** When set, MongoDB TTL index automatically deletes the document (and triggers cleanup) */
  expiresAt?: Date;
}

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

const JobSchema = new Schema<IJob, Model<IJob>>(
  {
    jobId: {
      type: String,
      required: [true, 'jobId is required'],
      unique: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'userId is required'],
    },
    status: {
      type: String,
      enum: Object.values(JobStatus),
      required: true,
      default: JobStatus.Pending,
    },
    inputText: {
      type: String,
      required: [true, 'inputText is required'],
      maxlength: [env.MAX_TEXT_LENGTH, `Text cannot exceed ${env.MAX_TEXT_LENGTH} characters`],
    },
    audioPath: {
      type: String,
      required: false,
    },
    audioSize: {
      type: Number,
      required: false,
      min: [0, 'audioSize cannot be negative'],
    },
    errorMessage: {
      type: String,
      required: false,
    },
    processingTimeMs: {
      type: Number,
      required: false,
      min: [0, 'processingTimeMs cannot be negative'],
    },
    expiresAt: {
      type: Date,
      required: false,
    },
  },
  {
    // Let Mongoose manage createdAt and updatedAt
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

// ---------------------------------------------------------------------------
// Indexes (from CLAUDE.md)
// ---------------------------------------------------------------------------

// List user's own jobs — compound keeps the sort cheap
JobSchema.index({ userId: 1, createdAt: -1 });

// Poll by jobId — must be unique across all users
JobSchema.index({ jobId: 1 }, { unique: true });

// MongoDB TTL: automatically removes documents when `expiresAt` is in the past.
// expireAfterSeconds: 0 means "delete at the exact expiresAt timestamp".
JobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

// Useful for worker health checks: "how many jobs are currently processing?"
JobSchema.index({ status: 1 });

// ---------------------------------------------------------------------------
// Pre-save hook
// ---------------------------------------------------------------------------

// Mongoose `timestamps: true` handles updatedAt automatically, but we also
// set expiresAt when a job transitions to `completed` so audio is cleaned up
// after AUDIO_TTL_HOURS without a separate cron job.
JobSchema.pre('save', function (next): void {
  const COMPLETED_STATUSES: JobStatus[] = [JobStatus.Completed];

  if (
    this.isModified('status') &&
    COMPLETED_STATUSES.includes(this.status) &&
    this.expiresAt === undefined
  ) {
    const expiryMs = env.AUDIO_TTL_HOURS * 60 * 60 * 1000;
    this.expiresAt = new Date(Date.now() + expiryMs);
  }

  next();
});

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export const JobModel: Model<IJob> = model<IJob>('Job', JobSchema);
