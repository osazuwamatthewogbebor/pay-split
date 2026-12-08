import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { InProcessMetrics } from '../../config/metrics.js';
import { runWithRequestContext } from '../../config/request-context.js';
import type { AppRequest } from '../types.js';

export function createRequestIdMiddleware(metrics: InProcessMetrics) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const appReq = req as AppRequest;
    const incoming = req.header('x-request-id');
    const requestId = incoming && incoming.trim() !== '' ? incoming.trim() : crypto.randomUUID();
    appReq.requestId = requestId;
    res.setHeader('x-request-id', requestId);

    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      metrics.recordHttpRequest(durationMs, res.statusCode);
    });

    runWithRequestContext({ requestId, ipAddress: req.ip }, () => {
      next();
    });
  };
}
