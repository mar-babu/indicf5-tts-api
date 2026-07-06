/**
 * @file tts.schema.ts
 * @description Zod validation schemas for the TTS API.
 *              Reused in route middleware and unit tests — single source of truth
 *              for request shape and Bengali text constraints.
 */

import { z } from 'zod';
import { env } from '../config/env';

// ---------------------------------------------------------------------------
// TTS job submission schema
// ---------------------------------------------------------------------------

export const TTSRequestSchema = z.object({
  text: z
    .string()
    .min(1, 'Text cannot be empty')
    .max(env.MAX_TEXT_LENGTH, `Text cannot exceed ${env.MAX_TEXT_LENGTH} characters`)
    .regex(/[\u0980-\u09FF]/, 'Text must contain at least one Bengali character'),
});

export type TTSRequest = z.infer<typeof TTSRequestSchema>;

// ---------------------------------------------------------------------------
// Job list query params schema
// ---------------------------------------------------------------------------

export const JobListQuerySchema = z.object({
  limit: z
    .string()
    .optional()
    .transform((v) => (v !== undefined ? parseInt(v, 10) : 20))
    .pipe(z.number().int().min(1).max(100)),
  offset: z
    .string()
    .optional()
    .transform((v) => (v !== undefined ? parseInt(v, 10) : 0))
    .pipe(z.number().int().min(0)),
});

export type JobListQuery = z.infer<typeof JobListQuerySchema>;
