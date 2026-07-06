/**
 * @file logger.ts
 * @description Winston structured JSON logger singleton.
 *              All application code must use this logger — never console.log in production.
 *              ⚠️  Never log: API keys, raw user input text, or any PII.
 */

import winston from 'winston';

const { combine, timestamp, json, colorize, simple } = winston.format;

const isDevelopment = process.env['NODE_ENV'] !== 'production';

export const logger = winston.createLogger({
  level: process.env['LOG_LEVEL'] ?? 'info',
  format: combine(timestamp(), json()),
  transports: [
    new winston.transports.Console({
      // In development use human-readable output; in production emit structured JSON
      format: isDevelopment ? combine(colorize(), simple()) : combine(timestamp(), json()),
    }),
  ],
});
