/**
 * @file jobService.ts
 * @description BullMQ job lifecycle management — submit, query, and list TTS jobs.
 *              All queries enforce per-user isolation by filtering on userId.
 *              The service owns the job creation flow: MongoDB document first, then
 *              BullMQ enqueue. If enqueue fails the MongoDB document is marked failed
 *              so no orphaned "pending" jobs accumulate.
 */

import crypto from 'crypto';
import { Types } from 'mongoose';
import { JobModel } from '../models/Job';
import { ttsQueue } from '../workers/ttsWorker';
import { JobStatus, TTSJobData } from '../types';
import { logger } from '../utils/logger';

// ---------------------------------------------------------------------------
// Lean document type — .lean() returns FlattenMaps<IJob> which is a plain object
// without Mongoose Document methods. We define a minimal shape for callers.
// ---------------------------------------------------------------------------

export interface LeanJob {
  jobId: string;
  userId: Types.ObjectId;
  status: string;
  inputText: string;
  audioPath?: string;
  audioSize?: number;
  errorMessage?: string;
  processingTimeMs?: number;
  createdAt: Date;
  updatedAt: Date;
  expiresAt?: Date;
}

// ---------------------------------------------------------------------------
// Submit
// ---------------------------------------------------------------------------

/**
 * Creates a new TTS job: persists a pending MongoDB document then enqueues into
 * BullMQ. Returns the generated jobId (UUID v4) for the client to poll.
 */
export async function submitTTSJob(userId: string, text: string): Promise<string> {
  const jobId = crypto.randomUUID();

  // 1. Create the MongoDB document first so the job is queryable immediately
  await JobModel.create({
    jobId,
    userId,
    status: JobStatus.Pending,
    inputText: text,
  });

  // 2. Enqueue into BullMQ — if this fails, mark the MongoDB doc as failed
  try {
    const jobData: TTSJobData = { jobId, userId, text };
    await ttsQueue.add('synthesize' as string, jobData, { jobId });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Queue unavailable';
    logger.error('Failed to enqueue TTS job', { jobId, error: message });

    await JobModel.updateOne(
      { jobId },
      { status: JobStatus.Failed, errorMessage: `Queue error: ${message}` },
    );

    throw err;
  }

  logger.info('TTS job submitted', { jobId, userId, textLength: text.length });
  return jobId;
}

// ---------------------------------------------------------------------------
// Query (single job)
// ---------------------------------------------------------------------------

/**
 * Fetches a single job by its jobId, scoped to the given userId.
 * Returns null if the job doesn't exist or belongs to a different user.
 * Uses .lean() for read-only performance.
 */
export async function findJobForUser(
  jobId: string,
  userId: string,
): Promise<LeanJob | null> {
  if (!jobId || !userId) return null;
  return JobModel.findOne({ jobId, userId }).lean() as Promise<LeanJob | null>;
}

// ---------------------------------------------------------------------------
// List (user's jobs)
// ---------------------------------------------------------------------------

/**
 * Returns all jobs belonging to a user, newest first.
 * Paginates via limit/offset to avoid unbounded result sets.
 */
export async function listJobsForUser(
  userId: string,
  limit = 20,
  offset = 0,
): Promise<LeanJob[]> {
  return JobModel.find({ userId })
    .sort({ createdAt: -1 })
    .skip(offset)
    .limit(limit)
    .lean() as unknown as Promise<LeanJob[]>;
}
