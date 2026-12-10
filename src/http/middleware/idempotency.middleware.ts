import { and, eq } from 'drizzle-orm';
import type { RequestHandler, Response } from 'express';
import type { AppDatabase } from '../../adapters/db/index.js';
import { idempotencyKeys } from '../../adapters/db/schema/index.js';
import { sha256Hex } from '../../config/crypto.js';
import { DomainError } from '../../domain/errors.js';
import type { AppRequest } from '../types.js';

const bigintReplacer = (_key: string, value: unknown): unknown =>
  typeof value === 'bigint' ? value.toString() : value;

export function createIdempotencyMiddleware(db: AppDatabase, scope: string): RequestHandler {
  return (req, res, next) => {
    void (async () => {
      const key = req.header('idempotency-key')?.trim();
      if (!key) {
        next(
          new DomainError(
            'VALIDATION_ERROR',
            'Missing required Idempotency-Key header for financial operation',
            400,
          ),
        );
        return;
      }

      const userId = (req as AppRequest).auth?.userId ?? null;
      const bodyValue: unknown = req.body ?? {};
      const requestHash = sha256Hex(JSON.stringify({ path: req.path, body: bodyValue }, bigintReplacer));

      if (userId) {
        const [existing] = await db
          .select()
          .from(idempotencyKeys)
          .where(
            and(
              eq(idempotencyKeys.userId, userId),
              eq(idempotencyKeys.scope, scope),
              eq(idempotencyKeys.key, key),
            ),
          )
          .limit(1);

        if (existing && existing.expiresAt.getTime() > Date.now()) {
          if (existing.requestHash !== requestHash) {
            next(
              new DomainError(
                'IDEMPOTENCY_CONFLICT',
                'Idempotency-Key reused with a different request payload',
                409,
              ),
            );
            return;
          }
          res.status(existing.responseStatus).json(existing.responseBody);
          return;
        }
      }

      const originalJson = res.json.bind(res);
      res.json = ((body: unknown) => {
        if (userId && res.statusCode >= 200 && res.statusCode < 300) {
          const recordBody =
            typeof body === 'object' && body !== null
              ? (JSON.parse(JSON.stringify(body, bigintReplacer)) as Record<string, unknown>)
              : { body };
          void db
            .insert(idempotencyKeys)
            .values({
              userId,
              scope,
              key,
              requestHash,
              responseStatus: res.statusCode,
              responseBody: recordBody,
              expiresAt: new Date(Date.now() + 48 * 3600_000),
            })
            .onConflictDoNothing();
        }
        return originalJson(body);
      }) as Response['json'];

      next();
    })().catch(next);
  };
}
