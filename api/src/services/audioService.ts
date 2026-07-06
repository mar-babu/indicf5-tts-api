/**
 * @file audioService.ts
 * @description Audio file operations — streaming, existence checks, and cleanup.
 *              Abstracts the filesystem so a future migration to S3 only requires
 *              swapping this module (all callers use the same interface).
 *
 *              Audio is stored under storage/{userId}/{jobId}.wav following the
 *              per-user isolation rule from root CLAUDE.md.
 */

import fs from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';
import { Response } from 'express';
import { logger } from '../utils/logger';
import { AppError } from '../exceptions/AppError';

// ---------------------------------------------------------------------------
// Stream audio to HTTP response
// ---------------------------------------------------------------------------

/**
 * Pipes a .wav file to the Express response with correct headers.
 * Uses fs.createReadStream for memory-efficient streaming — the entire file
 * is never loaded into memory.
 */
export function streamAudio(audioPath: string, res: Response): void {
  if (!audioExists(audioPath)) {
    throw new AppError('Audio file not found', 404, 'AUDIO_NOT_FOUND');
  }

  const stat = fs.statSync(audioPath);
  const filename = path.basename(audioPath);

  res.setHeader('Content-Type', 'audio/wav');
  res.setHeader('Content-Length', stat.size);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

  const stream = fs.createReadStream(audioPath);

  stream.on('error', (err: Error) => {
    logger.error('Audio stream error', { audioPath, error: err.message });
    // If headers haven't been sent yet, respond with 500
    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        error: 'Failed to stream audio',
        code: 'AUDIO_STREAM_ERROR',
      });
    }
  });

  stream.pipe(res);
}

// ---------------------------------------------------------------------------
// Existence check
// ---------------------------------------------------------------------------

/**
 * Synchronous check for whether an audio file exists on disk.
 * Used by route handlers to return 404 early before attempting to stream.
 */
export function audioExists(audioPath: string): boolean {
  return fs.existsSync(audioPath);
}

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------

/**
 * Deletes a single audio file. Logs but does not throw on ENOENT (file already
 * gone — this is expected when TTL cleanup and manual deletion race).
 */
export async function deleteAudio(audioPath: string): Promise<void> {
  try {
    await fsPromises.unlink(audioPath);
    logger.info('Audio file deleted', { audioPath });
  } catch (err: unknown) {
    if (isNodeError(err) && err.code === 'ENOENT') {
      logger.warn('Audio file already deleted', { audioPath });
      return;
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Type guard
// ---------------------------------------------------------------------------

interface NodeError extends Error {
  code?: string;
}

function isNodeError(err: unknown): err is NodeError {
  return err instanceof Error;
}
