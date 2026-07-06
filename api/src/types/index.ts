/**
 * @file index.ts
 * @description Shared TypeScript types and interfaces for the IndicF5 TTS API.
 *              Defines the JobStatus enum and all shared data-transfer interfaces
 *              used across routes, services, workers, and models.
 */

// ---------------------------------------------------------------------------
// Job lifecycle
// ---------------------------------------------------------------------------

/**
 * All possible states a TTS job can be in throughout its lifecycle.
 * Maps 1-to-1 with the state machine documented in root CLAUDE.md.
 */
export enum JobStatus {
  Pending = 'pending',
  Processing = 'processing',
  Completed = 'completed',
  Failed = 'failed',
  Timeout = 'timeout',
}

// ---------------------------------------------------------------------------
// BullMQ job payload
// ---------------------------------------------------------------------------

/**
 * Data payload enqueued into BullMQ for each TTS synthesis request.
 * The worker reads this verbatim — all fields are required at enqueue time.
 */
export interface TTSJobData {
  jobId: string;
  userId: string;
  text: string;
}

// ---------------------------------------------------------------------------
// API response shapes (matches root CLAUDE.md envelope spec)
// ---------------------------------------------------------------------------

/**
 * Standard success envelope returned by all Node.js API endpoints.
 */
export interface SuccessResponse<T> {
  success: true;
  data: T;
}

/**
 * Standard error envelope returned by the global error handler.
 */
export interface ErrorResponse {
  success: false;
  error: string;
  code: string;
}

/**
 * 202 Accepted response returned when a TTS job is submitted.
 */
export interface JobCreatedResponse {
  jobId: string;
  status: JobStatus.Pending;
  pollUrl: string;
}

// ---------------------------------------------------------------------------
// Job status poll response
// ---------------------------------------------------------------------------

/**
 * Shape of the data object returned when polling /api/v1/tts/jobs/:id.
 * `downloadUrl` and `errorMessage` are only present once the job has settled.
 */
export interface JobStatusData {
  jobId: string;
  status: JobStatus;
  createdAt: string;
  updatedAt: string;
  downloadUrl?: string;
  errorMessage?: string;
}

// ---------------------------------------------------------------------------
// Python sidecar internal contract
// ---------------------------------------------------------------------------

/**
 * Request body sent by the BullMQ worker to the Python FastAPI sidecar
 * at POST /synthesize. Never exposed externally.
 */
export interface InferenceRequest {
  text: string;
  jobId: string;
}

/**
 * Success response from the Python sidecar after inference completes.
 */
export interface InferenceResponse {
  audioPath: string;
  durationSeconds: number;
}

// ---------------------------------------------------------------------------
// Health check
// ---------------------------------------------------------------------------

/**
 * Shape of the /health endpoint response for both services.
 */
export interface HealthResponse {
  status: 'ok';
  uptime: number;
  timestamp: string;
  services?: {
    mongo: 'ok' | 'error';
    redis: 'ok' | 'error';
  };
}
