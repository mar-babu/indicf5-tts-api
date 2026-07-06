/**
 * @file response.ts
 * @description Typed response helper functions implementing the standard API envelope
 *              defined in root CLAUDE.md. Every route handler must use these helpers
 *              instead of calling res.json() directly, to guarantee envelope consistency.
 *
 * Success envelope:   { success: true, data: T }
 * Error envelope:     { success: false, error: string, code: string }
 * Job-created (202):  { jobId, status, pollUrl }
 */

import { Response } from 'express';
import { JobCreatedResponse, JobStatus } from '../types';

// ---------------------------------------------------------------------------
// Generic success response
// ---------------------------------------------------------------------------

/**
 * Sends a 200 (or custom status) success response wrapped in the standard envelope.
 */
export const sendSuccess = <T>(res: Response, data: T, status = 200): void => {
  res.status(status).json({ success: true, data });
};

// ---------------------------------------------------------------------------
// Error response
// ---------------------------------------------------------------------------

/**
 * Sends a structured error response. Called exclusively by the global error handler
 * so the envelope format is consistent across every error path.
 */
export const sendError = (
  res: Response,
  message: string,
  code: string,
  status: number,
): void => {
  res.status(status).json({ success: false, error: message, code });
};

// ---------------------------------------------------------------------------
// 202 Accepted — async job created
// ---------------------------------------------------------------------------

/**
 * Sends a 202 Accepted response when a TTS job has been enqueued.
 * The client should poll `pollUrl` to check for completion.
 */
export const sendJobCreated = (res: Response, jobId: string): void => {
  const body: JobCreatedResponse = {
    jobId,
    status: JobStatus.Pending,
    pollUrl: `/api/v1/tts/jobs/${jobId}`,
  };
  res.status(202).json(body);
};
