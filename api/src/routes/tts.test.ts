import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { Types } from 'mongoose';
import { z } from 'zod';

// ---------------------------------------------------------------------------
// vi.hoisted() — declare mock fns and constants before vi.mock factories hoist
// ---------------------------------------------------------------------------

const VALID_API_KEY = 'sk-test-valid-key';
const USER_ID = new Types.ObjectId();

const {
  mockSubmitTTSJob,
  mockFindJobForUser,
  mockListJobsForUser,
  mockAudioExists,
  mockStreamAudio,
  MAX_TEXT_LENGTH,
} = vi.hoisted(() => ({
  mockSubmitTTSJob: vi.fn(),
  mockFindJobForUser: vi.fn(),
  mockListJobsForUser: vi.fn(),
  mockAudioExists: vi.fn(),
  mockStreamAudio: vi.fn(),
  MAX_TEXT_LENGTH: 1000,
}));

// ---------------------------------------------------------------------------
// Mock all external dependencies
// ---------------------------------------------------------------------------

// Config env — must be mocked before schema so MAX_TEXT_LENGTH is correct
vi.mock('../config/env', () => ({
  env: { MAX_TEXT_LENGTH },
}));

// Zod schema — mock directly so env.MAX_TEXT_LENGTH in schema closure is correct
vi.mock('../schemas/tts.schema', () => ({
  TTSRequestSchema: z.object({
    text: z
      .string()
      .min(1)
      .max(MAX_TEXT_LENGTH, `Text cannot exceed ${MAX_TEXT_LENGTH} characters`)
      .regex(/[\u0980-\u09FF]/, 'Text must contain at least one Bengali character'),
  }),
}));

// Auth — succeeds with VALID_API_KEY, rejects with 401 otherwise.
// Using a simple status send avoids require() inside the factory.
vi.mock('../middleware/auth', () => ({
  authenticate: vi.fn((
    req: import('express').Request,
    res: import('express').Response,
    next: import('express').NextFunction,
  ) => {
    const key = req.header('x-api-key');
    if (key === VALID_API_KEY) {
      (req as import('express').Request & { user: unknown }).user = {
        _id: USER_ID,
        apiKey: VALID_API_KEY,
        rateLimit: { requestsPerHour: 100 },
        isActive: true,
      };
      next();
    } else {
      res.status(401).json({ success: false, error: 'Invalid API key', code: 'AUTH_KEY_INVALID' });
    }
  }),
}));

// Rate limit — always passes in tests
vi.mock('../middleware/rateLimit', () => ({
  perUserRateLimit: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

// Job service
vi.mock('../services/jobService', () => ({
  submitTTSJob: mockSubmitTTSJob,
  findJobForUser: mockFindJobForUser,
  listJobsForUser: mockListJobsForUser,
}));

// Audio service
vi.mock('../services/audioService', () => ({
  audioExists: mockAudioExists,
  streamAudio: mockStreamAudio,
}));

// Logger
vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// Redis (transitively imported)
vi.mock('../config/redis', () => ({
  redis: { pipeline: vi.fn() },
}));

// BullMQ worker (side-effect import via jobService)
vi.mock('../workers/ttsWorker', () => ({
  ttsQueue: { add: vi.fn() },
  ttsWorker: { close: vi.fn() },
}));

import { createApp } from '../app';
import { JobStatus } from '../types';

const app = createApp();

// ---------------------------------------------------------------------------
// POST /api/v1/tts/jobs
// ---------------------------------------------------------------------------

describe('POST /api/v1/tts/jobs', () => {
  const BENGALI_TEXT = 'আমি বাংলায় কথা বলি।';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 202 with jobId for valid Bengali text and valid API key', async () => {
    mockSubmitTTSJob.mockResolvedValueOnce('test-job-uuid');

    const res = await request(app)
      .post('/api/v1/tts/jobs')
      .set('x-api-key', VALID_API_KEY)
      .send({ text: BENGALI_TEXT });

    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ jobId: 'test-job-uuid', status: 'pending' });
    expect(mockSubmitTTSJob).toHaveBeenCalledWith(USER_ID.toString(), BENGALI_TEXT);
  });

  it('returns 400 for empty text', async () => {
    const res = await request(app)
      .post('/api/v1/tts/jobs')
      .set('x-api-key', VALID_API_KEY)
      .send({ text: '' });

    expect(res.status).toBe(400);
    expect(mockSubmitTTSJob).not.toHaveBeenCalled();
  });

  it('returns 400 for non-Bengali (English) text', async () => {
    const res = await request(app)
      .post('/api/v1/tts/jobs')
      .set('x-api-key', VALID_API_KEY)
      .send({ text: 'Hello world this is English text' });

    expect(res.status).toBe(400);
    expect(mockSubmitTTSJob).not.toHaveBeenCalled();
  });

  it('returns 400 for text exceeding MAX_TEXT_LENGTH', async () => {
    const longText = 'আমি'.repeat(400); // ~1200 chars > 1000 limit

    const res = await request(app)
      .post('/api/v1/tts/jobs')
      .set('x-api-key', VALID_API_KEY)
      .send({ text: longText });

    expect(res.status).toBe(400);
    expect(mockSubmitTTSJob).not.toHaveBeenCalled();
  });

  it('returns 401 when no API key is provided', async () => {
    const res = await request(app)
      .post('/api/v1/tts/jobs')
      .send({ text: BENGALI_TEXT });

    expect(res.status).toBe(401);
    expect(mockSubmitTTSJob).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// GET /api/v1/tts/jobs/:id
// ---------------------------------------------------------------------------

describe('GET /api/v1/tts/jobs/:id', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns job object for a valid job owned by the requesting user', async () => {
    const now = new Date();
    mockFindJobForUser.mockResolvedValueOnce({
      jobId: 'test-job-uuid',
      userId: USER_ID,
      status: JobStatus.Pending,
      inputText: 'আমি বাংলায় কথা বলি।',
      createdAt: now,
      updatedAt: now,
    });

    const res = await request(app)
      .get('/api/v1/tts/jobs/test-job-uuid')
      .set('x-api-key', VALID_API_KEY);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.jobId).toBe('test-job-uuid');
    expect(res.body.data.status).toBe(JobStatus.Pending);
  });

  it('returns 404 for a job owned by a different user (isolation check)', async () => {
    // findJobForUser returns null — enforces userId filter in the query
    mockFindJobForUser.mockResolvedValueOnce(null);

    const res = await request(app)
      .get('/api/v1/tts/jobs/other-users-job')
      .set('x-api-key', VALID_API_KEY);

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('JOB_NOT_FOUND');
  });
});

// ---------------------------------------------------------------------------
// GET /api/v1/tts/jobs/:id/audio
// ---------------------------------------------------------------------------

describe('GET /api/v1/tts/jobs/:id/audio', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 200 audio/wav for a completed job with existing audio file', async () => {
    const fakeWav = Buffer.from('RIFF....fake-wav-data');
    mockFindJobForUser.mockResolvedValueOnce({
      jobId: 'completed-job',
      userId: USER_ID,
      status: JobStatus.Completed,
      audioPath: '/app/storage/user/completed-job.wav',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    mockAudioExists.mockReturnValueOnce(true);
    mockStreamAudio.mockImplementationOnce((_path: string, res: import('express').Response) => {
      res.setHeader('Content-Type', 'audio/wav');
      res.status(200).send(fakeWav);
    });

    const res = await request(app)
      .get('/api/v1/tts/jobs/completed-job/audio')
      .set('x-api-key', VALID_API_KEY);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch('audio/wav');
    expect(mockStreamAudio).toHaveBeenCalledWith('/app/storage/user/completed-job.wav', expect.anything());
  });

  it('returns 410 Gone when audio file has been deleted after TTL expiry', async () => {
    mockFindJobForUser.mockResolvedValueOnce({
      jobId: 'expired-job',
      userId: USER_ID,
      status: JobStatus.Completed,
      audioPath: '/app/storage/user/expired-job.wav',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    mockAudioExists.mockReturnValueOnce(false); // File deleted

    const res = await request(app)
      .get('/api/v1/tts/jobs/expired-job/audio')
      .set('x-api-key', VALID_API_KEY);

    expect(res.status).toBe(410);
    expect(res.body.code).toBe('AUDIO_EXPIRED');
  });
});
