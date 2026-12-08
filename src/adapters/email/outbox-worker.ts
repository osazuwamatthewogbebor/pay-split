import { and, asc, eq, lt, lte, sql } from 'drizzle-orm';
import type pino from 'pino';
import type { AppDatabase } from '../db/index.js';
import { outboxEvents } from '../db/schema/index.js';
import type { NotificationEventType } from '../../domain/notification-policy.js';
import type { EmailPort } from '../../ports/email.port.js';
import { captureExceptionSafe } from '../../config/sentry.js';
import { renderOutboxEmail, type OutboxEmailPayload } from './templates.js';

const MAX_ATTEMPTS = 5;

export class OutboxWorker {
  private draining = false;
  private wakeRequested = false;
  private retryTimer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    private readonly db: AppDatabase,
    private readonly emailPort: EmailPort,
    private readonly logger: pino.Logger,
  ) {}

  public wake(): void {
    if (this.stopped) return;
    if (this.draining) {
      this.wakeRequested = true;
      return;
    }
    queueMicrotask(() => {
      void this.drain();
    });
  }

  public stop(): void {
    this.stopped = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  public async drain(): Promise<void> {
    if (this.draining || this.stopped) return;
    this.draining = true;

    try {
      // Recover locks stuck > 5 minutes after a process crash
      const staleCutoff = new Date(Date.now() - 5 * 60_000);
      await this.db
        .update(outboxEvents)
        .set({ status: 'PENDING', lockedAt: null })
        .where(and(eq(outboxEvents.status, 'PROCESSING'), lt(outboxEvents.lockedAt, staleCutoff)));

      const isStopped = (): boolean => this.stopped;
      for (let i = 0; i < 50; i += 1) {
        if (isStopped()) break;
        const batch = await this.claimBatch(10);
        if (batch.length === 0) break;

        for (const row of batch) {
          await this.processRow(row);
        }
      }

      await this.scheduleNextRetryIfNeeded();
    } catch (err: unknown) {
      this.logger.error({ err }, 'OutboxWorker drain failed');
      captureExceptionSafe(err, { component: 'OutboxWorker' });
    } finally {
      this.draining = false;
      if (this.wakeRequested) {
        this.wakeRequested = false;
        this.wake();
      }
    }
  }

  private async claimBatch(limit: number): Promise<Array<typeof outboxEvents.$inferSelect>> {
    return this.db.transaction(async (tx) => {
      const now = new Date();
      const rows = await tx
        .select()
        .from(outboxEvents)
        .where(and(eq(outboxEvents.status, 'PENDING'), lte(outboxEvents.nextAttemptAt, now)))
        .orderBy(asc(outboxEvents.createdAt))
        .limit(limit)
        .for('update', { skipLocked: true });

      if (rows.length === 0) return [];

      const ids = rows.map((r) => r.id);
      await tx
        .update(outboxEvents)
        .set({ status: 'PROCESSING', lockedAt: now })
        .where(sql`${outboxEvents.id} = ANY(${sql.raw(`ARRAY[${ids.map((id) => `'${id}'::uuid`).join(',')}]`)})`);

      return rows;
    });
  }

  private async processRow(row: typeof outboxEvents.$inferSelect): Promise<void> {
    try {
      const payload = row.payload as unknown as OutboxEmailPayload;
      const email = renderOutboxEmail(row.eventType as NotificationEventType, payload);
      await this.emailPort.send(email);

      await this.db
        .update(outboxEvents)
        .set({
          status: 'SENT',
          processedAt: new Date(),
          lockedAt: null,
          lastError: null,
        })
        .where(eq(outboxEvents.id, row.id));
    } catch (err: unknown) {
      const attempts = row.attempts + 1;
      const errMsg = err instanceof Error ? err.message : String(err);

      if (attempts >= MAX_ATTEMPTS) {
        await this.db
          .update(outboxEvents)
          .set({
            status: 'DEAD',
            attempts,
            lockedAt: null,
            lastError: errMsg,
          })
          .where(eq(outboxEvents.id, row.id));
        this.logger.error({ outboxId: row.id, eventType: row.eventType, errMsg }, 'Outbox event moved to DEAD DLQ');
        captureExceptionSafe(err, { outboxId: row.id, eventType: row.eventType });
        return;
      }

      const baseDelayMs = Math.min(600_000, 10_000 * 2 ** (attempts - 1));
      const jitterMs = Math.floor(Math.random() * 3_000);
      const nextAttemptAt = new Date(Date.now() + baseDelayMs + jitterMs);

      await this.db
        .update(outboxEvents)
        .set({
          status: 'PENDING',
          attempts,
          nextAttemptAt,
          lockedAt: null,
          lastError: errMsg,
        })
        .where(eq(outboxEvents.id, row.id));
    }
  }

  private async scheduleNextRetryIfNeeded(): Promise<void> {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }

    const [next] = await this.db
      .select({ nextAttemptAt: outboxEvents.nextAttemptAt })
      .from(outboxEvents)
      .where(eq(outboxEvents.status, 'PENDING'))
      .orderBy(asc(outboxEvents.nextAttemptAt))
      .limit(1);

    if (!next) return; // Zero idle polling — Neon scales to zero cleanly

    const delayMs = Math.max(500, next.nextAttemptAt.getTime() - Date.now());
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.wake();
    }, delayMs);
    this.retryTimer.unref();
  }
}
