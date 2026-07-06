/**
 * @file index.ts
 * @description Central router — mounts all sub-routers under their /api/v1/* prefixes.
 *              Import this single router in app.ts to keep the app setup minimal.
 */

import { Router } from 'express';
import { ttsRouter } from './tts';
import { adminRouter } from './admin';
import { healthRouter } from './health';

const router = Router();

router.use('/tts', ttsRouter);
router.use('/admin', adminRouter);
router.use('/health', healthRouter);

export { router as apiRouter };
