import type { NextFunction, Request, Response } from 'express';
import type pino from 'pino';
import { ZodError } from 'zod';
import { captureExceptionSafe } from '../../config/sentry.js';
import { DomainError } from '../../domain/errors.js';
import type { AppRequest } from '../types.js';

export function createErrorMiddleware(logger: pino.Logger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const requestId = (req as AppRequest).requestId ?? 'unknown';

    if (err instanceof DomainError) {
      res.status(err.statusCode).json({
        success: false,
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
          requestId,
        },
      });
      return;
    }

    if (
      err instanceof SyntaxError &&
      typeof (err as unknown as { status?: unknown }).status === 'number' &&
      (err as unknown as { status: number }).status === 400
    ) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Malformed JSON request body',
          requestId,
        },
      });
      return;
    }

    if (err instanceof ZodError) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          details: {
            issues: err.issues.map((i) => ({
              path: i.path.join('.'),
              message: i.message,
            })),
          },
          requestId,
        },
      });
      return;
    }

    logger.error({ err, requestId, path: req.path }, 'Unhandled server error');
    captureExceptionSafe(err, { requestId, path: req.path, method: req.method });

    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected internal error occurred',
        requestId,
      },
    });
  };
}