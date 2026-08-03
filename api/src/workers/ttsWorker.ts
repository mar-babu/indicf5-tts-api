/**
 * @file ttsWorker.ts
 * @description BullMQ Queue singleton and Worker definition for TTS synthesis jobs.
 *              The worker picks jobs from Redis, calls the Python inference sidecar,
 *              writes audio to disk, and updates the MongoDB job document at every
 *              lifecycle transition.
 *
 *              Concurrency is locked to env.WORKER_CONCURRENCY (default 1) because
 *              the Python sidecar holds a single GPU and cannot parallelise safely.
 */

import { Queue, Worker, Job, ConnectionOptions } from 'bullmq';
import axios, { AxiosError } from 'axios';
import fs from 'fs/promises';
import path from 'path';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { JobModel } from '../models/Job';
import { JobStatus, TTSJobData } from '../types';

// BullMQ bundles its own ioredis internally — pass the URL string so there is
// no cross-package type incompatibility under exactOptionalPropertyTypes.
const bullConnection: ConnectionOptions = { url: env.REDIS_URL };

// ---------------------------------------------------------------------------
// Queue singleton — import this wherever you need to enqueue jobs
// ---------------------------------------------------------------------------

export const ttsQueue = new Queue<TTSJobData>('tts', {
  connection: bullConnection,
  defaultJobOptions: {
    attempts: 2,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { count: 100 },
    removeOnFail: { count: 50 },
    // Note: `timeout` was removed from defaultJobOptions in BullMQ 5.
    // The 2-min hard limit is enforced via the axios timeout inside the processor.
  },
});

// ---------------------------------------------------------------------------
// Processor
// ---------------------------------------------------------------------------

/**
 * Processes a single TTS job end-to-end:
 *   1. Mark as processing in MongoDB
 *   2. Belt-and-suspenders text validation
 *   3. Call the Python inference sidecar
 *   4. Write audio bytes to disk
 *   5. Update MongoDB with completion metadata
 *
 * On ANY failure the job document is updated to failed/timeout so no job is
 * ever left stuck in "processing".
 */
async function processTTSJob(job: Job<TTSJobData>): Promise<void> {
  const { jobId, userId, text } = job.data;
  const startTime = Date.now();

  logger.info('Processing TTS job', { jobId, userId, textLength: text.length });

  // 1. Mark as processing
  await JobModel.updateOne({ jobId }, { status: JobStatus.Processing });

  try {
    // 2. Belt-and-suspenders validation (API already validated, but sidecar trusts us)
    if (!text || text.trim().length === 0) {
      throw new Error('Empty text received by worker');
    }

    if (text.length > env.MAX_TEXT_LENGTH) {
      throw new Error(`Text exceeds maximum length of ${env.MAX_TEXT_LENGTH}`);
    }

    // 3. Call the Python inference sidecar
    const response = await axios.post<Buffer>(
      `${env.INFERENCE_URL}/synthesize`,
      { text, jobId },
      {
        responseType: 'arraybuffer',
        timeout: 110_000, // Just under the 120s BullMQ hard timeout
        headers: { 'Content-Type': 'application/json' },
      },
    );

    const audioBuffer = Buffer.from(response.data);

    // 4. Create user directory and write audio
    const userDir = path.join(env.AUDIO_STORAGE_PATH, userId);
    await fs.mkdir(userDir, { recursive: true });

    const audioPath = path.join(userDir, `${jobId}.wav`);
    await fs.writeFile(audioPath, audioBuffer);

    const processingTimeMs = Date.now() - startTime;

    // 5. Update MongoDB — completed
    const expiresAt = new Date(Date.now() + env.AUDIO_TTL_HOURS * 60 * 60 * 1000);

    await JobModel.updateOne(
      { jobId },
      {
        status: JobStatus.Completed,
        audioPath,
        audioSize: audioBuffer.length,
        processingTimeMs,
        expiresAt,
      },
    );

    logger.info('TTS job completed', { jobId, processingTimeMs, audioSize: audioBuffer.length });
  } catch (err: unknown) {
    const processingTimeMs = Date.now() - startTime;
    const isTimeout = isTimeoutError(err);
    const status = isTimeout ? JobStatus.Timeout : JobStatus.Failed;
    const errorMessage = err instanceof Error ? err.message : 'Unknown worker error';

    logger.error(`TTS job ${status}`, { jobId, processingTimeMs, error: errorMessage });

    // Always update MongoDB so the job is never stuck in "processing"
    await JobModel.updateOne(
      { jobId },
      {
        status,
        errorMessage,
        processingTimeMs,
      },
    );

    // Re-throw so BullMQ can apply its retry policy (attempts: 2, exponential backoff)
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Timeout detection
// ---------------------------------------------------------------------------

/**
 * Detects whether an error is an Axios timeout (ECONNABORTED) or a BullMQ
 * timeout so we can tag the job status as 'timeout' for observability.
 */
function isTimeoutError(err: unknown): boolean {
  if (err instanceof AxiosError) {
    return err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT';
  }
  if (err instanceof Error) {
    return err.message.toLowerCase().includes('timed out');
  }
  return false;
}

// ---------------------------------------------------------------------------
// Worker instance
// ---------------------------------------------------------------------------

export const ttsWorker = new Worker<TTSJobData>('tts', processTTSJob, {
  connection: bullConnection,
  concurrency: env.WORKER_CONCURRENCY,
  limiter: {
    max: 10,
    duration: 60_000, // Global: max 10 jobs/minute (GPU backpressure)
  },
});

// ---------------------------------------------------------------------------
// Worker lifecycle events
// ---------------------------------------------------------------------------

ttsWorker.on('completed', (job: Job<TTSJobData>) => {
  logger.info(`Worker: job ${job.id ?? 'unknown'} completed`);
});

ttsWorker.on('failed', (job: Job<TTSJobData> | undefined, err: Error) => {
  logger.error(`Worker: job ${job?.id ?? 'unknown'} failed`, { error: err.message });
});

ttsWorker.on('error', (err: Error) => {
  logger.error('Worker error', { error: err.message });
});
