/**
 * @file AppError.ts
 * @description Custom application error class that carries HTTP status codes and
 *              machine-readable error codes alongside a human-readable message.
 *              The global error handler (middleware/errorHandler.ts) uses `instanceof
 *              AppError` to distinguish operational errors from unexpected crashes,
 *              and formats them into the standard error envelope:
 *              { success: false, error: "...", code: "..." }
 */

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    // Mark as an expected operational error so the global error handler does
    // NOT log a full stack trace (which would be noise for e.g. 400/404 errors).
    this.isOperational = true;

    // Restore the prototype chain broken by extending built-in Error in TS.
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
