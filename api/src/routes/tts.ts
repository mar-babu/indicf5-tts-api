/**
 * @file tts.ts
 * @description TTS job routes — submit, poll, download, and list.
 *              All routes require API key authentication and per-user rate limiting.
 *              Per-user isolation is enforced at every query: jobs are always looked
 *              up by both jobId AND userId so users cannot access each other's jobs.
 */

import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { perUserRateLimit } from '../middleware/rateLimit';
import { validate } from '../middleware/validate';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess, sendJobCreated } from '../utils/response';
import { AppError } from '../exceptions/AppError';
import { TTSRequestSchema } from '../schemas/tts.schema';
import { submitTTSJob, findJobForUser, listJobsForUser } from '../services/jobService';
import { streamAudio, audioExists } from '../services/audioService';
import { JobStatus } from '../types';

const router = Router();

// Apply auth + rate limit to every route in this router
router.use(authenticate);
router.use(perUserRateLimit());

// ---------------------------------------------------------------------------
// POST /jobs — Submit a TTS job
// ---------------------------------------------------------------------------

router.post(
  '/jobs',
  validate(TTSRequestSchema),
  asyncHandler(async (req, res) => {
    const { text } = req.body as { text: string };
    const userId: string = req.user._id.toString();

    const jobId = await submitTTSJob(userId, text);

    sendJobCreated(res, jobId);
  }),
);

// ---------------------------------------------------------------------------
// GET /jobs — List user's own jobs
// ---------------------------------------------------------------------------

router.get(
  '/jobs',
  asyncHandler(async (req, res) => {
    const userId: string = req.user._id.toString();
    const limit = parseIntParam(req.query['limit'], 20, 1, 100);
    const offset = parseIntParam(req.query['offset'], 0, 0);

    const jobs = await listJobsForUser(userId, limit, offset);

    // Strip internal fields before sending
    const data = jobs.map((job) => ({
      jobId: job.jobId,
      status: job.status,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      processingTimeMs: job.processingTimeMs,
      errorMessage: job.errorMessage,
      expiresAt: job.expiresAt,
    }));

    sendSuccess(res, { jobs: data, count: data.length });
  }),
);

// ---------------------------------------------------------------------------
// GET /jobs/:id — Poll job status
// ---------------------------------------------------------------------------

router.get(
  '/jobs/:id',
  asyncHandler(async (req, res) => {
    const jobId = req.params['id'] as string;
    if (!jobId) {
      throw new AppError('Job ID is required', 400, 'INVALID_JOB_ID');
    }

    const userId: string = req.user._id.toString();
    const job = await findJobForUser(jobId, userId);

    if (!job) {
      throw new AppError('Job not found', 404, 'JOB_NOT_FOUND');
    }

    const data: Record<string, unknown> = {
      jobId: job.jobId,
      status: job.status,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      processingTimeMs: job.processingTimeMs,
      expiresAt: job.expiresAt,
    };

    if (job.status === JobStatus.Completed) {
      data['downloadUrl'] = `/api/v1/tts/jobs/${job.jobId}/audio`;
      data['audioSize'] = job.audioSize;
    }

    if (job.status === JobStatus.Failed || job.status === JobStatus.Timeout) {
      data['errorMessage'] = job.errorMessage;
    }

    sendSuccess(res, data);
  }),
);

// ---------------------------------------------------------------------------
// GET /jobs/:id/audio — Download completed audio
// ---------------------------------------------------------------------------

router.get(
  '/jobs/:id/audio',
  asyncHandler(async (req, res) => {
    const jobId = req.params['id'] as string;
    if (!jobId) {
      throw new AppError('Job ID is required', 400, 'INVALID_JOB_ID');
    }

    const userId: string = req.user._id.toString();
    const job = await findJobForUser(jobId, userId);

    if (!job) {
      throw new AppError('Job not found', 404, 'JOB_NOT_FOUND');
    }

    if (job.status !== JobStatus.Completed) {
      throw new AppError(
        `Job is not completed (current status: ${job.status})`,
        409,
        'JOB_NOT_COMPLETED',
      );
    }

    if (!job.audioPath) {
      throw new AppError('Audio path missing on completed job', 500, 'AUDIO_PATH_MISSING');
    }

    // 410 Gone — job completed but file has been cleaned up by TTL
    if (!audioExists(job.audioPath)) {
      throw new AppError('Audio file has expired and been deleted', 410, 'AUDIO_EXPIRED');
    }

    streamAudio(job.audioPath, res);
  }),
);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function parseIntParam(
  raw: unknown,
  defaultVal: number,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
): number {
  if (raw === undefined || raw === null) return defaultVal;
  const str = typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '';
  const parsed = parseInt(str, 10);
  if (Number.isNaN(parsed)) return defaultVal;
  return Math.min(Math.max(parsed, min), max);
}

export { router as ttsRouter };
