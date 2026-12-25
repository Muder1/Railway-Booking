import { ZodError } from 'zod';

export class AppError extends Error {
  constructor(statusCode, message, code = 'APP_ERROR', details = null) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      ...(err.details ? { details: err.details } : {}),
    });
  }

  if (err instanceof ZodError) {
    return res.status(400).json({
      error: 'Validation failed',
      code: 'VALIDATION_ERROR',
      details: err.errors.map((e) => ({ path: e.path.join('.'), message: e.message })),
    });
  }

  if (err?.code === 'P2002') {
    return res.status(409).json({
      error: 'Resource already exists or violates a unique constraint',
      code: 'CONFLICT',
    });
  }

  console.error('[Unhandled Error]', err);
  return res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
}