import { sql } from 'drizzle-orm';
import { Router } from 'express';
import type { AppDatabase } from '../../adapters/db/index.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { okResponse } from '../types.js';

export function createHealthRouter(db: AppDatabase): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.status(200).json(
      okResponse({
        status: 'ok',
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.round(process.uptime()),
      }),
    );
  });

  router.get(
    '/health/ready',
    asyncHandler(async (_req, res) => {
      const start = Date.now();
      await db.execute(sql`SELECT 1`);
      res.status(200).json(
        okResponse({
          status: 'ready',
          database: 'connected',
          dbLatencyMs: Date.now() - start,
        }),
      );
    }),
  );

  return router;
}
