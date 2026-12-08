import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type pino from 'pino';
import type { AppDatabase, DbTx } from '../adapters/db/index.js';
import { notificationPreferences, notifications, outboxEvents } from '../adapters/db/schema/index.js';
import type { OutboxWorker } from '../adapters/email/outbox-worker.js';
import {
  NOTIFICATION_EVENT_POLICIES,
  resolveNotificationDelivery,
  type NotificationEventType,
  type NotificationPreferenceState,
} from '../domain/notification-policy.js';

export interface EnqueueNotificationInput {
  userId: string;
  toEmail: string;
  firstName?: string;
  eventType: NotificationEventType;
  dedupeKey: string;
  title: string;
  body: string;
  templateData: Record<string, string | number | boolean | null | undefined>;
  metadata?: Record<string, unknown>;
}

const DEFAULT_PREFS: NotificationPreferenceState = {
  emailEnabled: true,
  pushEnabled: false,
  smsEnabled: false,
  salaryReceived: true,
  disbursementReceipt: true,
  splitExecutedSummary: true,
  insufficientFundsAlert: true,
  upcomingExpectedSalary: true,
  monthlySplitSummary: true,
};

export class NotificationService {
  constructor(
    private readonly db: AppDatabase,
    private readonly outboxWorker: OutboxWorker,
    private readonly logger: pino.Logger,
  ) {}

  public wakeOutbox(): void {
    this.outboxWorker.wake();
  }

  public async enqueueInSavepoint(tx: DbTx, input: EnqueueNotificationInput): Promise<void> {
    try {
      await tx.transaction(async (sp) => {
        const prefs = await this.getOrCreatePrefsInTx(sp, input.userId);
        const delivery = resolveNotificationDelivery(input.eventType, prefs);

        if (delivery.sendInApp) {
          await sp
            .insert(notifications)
            .values({
              userId: input.userId,
              eventType: input.eventType,
              dedupeKey: input.dedupeKey,
              title: input.title,
              body: input.body,
              metadata: input.metadata ?? null,
            })
            .onConflictDoNothing({ target: [notifications.userId, notifications.dedupeKey] });
        }

        if (delivery.sendEmail) {
          await sp
            .insert(outboxEvents)
            .values({
              eventType: input.eventType,
              dedupeKey: `email:${input.dedupeKey}`,
              payload: {
                toEmail: input.toEmail,
                firstName: input.firstName,
                data: input.templateData,
              },
            })
            .onConflictDoNothing({ target: outboxEvents.dedupeKey });
        }
      });
    } catch (err: unknown) {
      // FR-24: Notification failures must never block or roll back financial ledger transactions
      this.logger.warn(
        { err, userId: input.userId, eventType: input.eventType },
        'Notification enqueue failed inside savepoint; financial tx preserved',
      );
    }
  }

  public async getPreferencesView(userId: string) {
    const prefs = await this.db.transaction((tx) => this.getOrCreatePrefsInTx(tx, userId));
    const mandatoryNotices = Object.entries(NOTIFICATION_EVENT_POLICIES)
      .filter(([, policy]) => policy.category === 'MANDATORY')
      .map(([eventType, policy]) => ({
        eventType,
        label: policy.label,
        locked: true,
      }));

    return {
      channels: {
        email: { enabled: prefs.emailEnabled, supported: true },
        push: { enabled: prefs.pushEnabled, supported: false },
        sms: { enabled: prefs.smsEnabled, supported: false },
      },
      optionalEvents: {
        salaryReceived: prefs.salaryReceived,
        disbursementReceipt: prefs.disbursementReceipt,
        splitExecutedSummary: prefs.splitExecutedSummary,
        insufficientFundsAlert: prefs.insufficientFundsAlert,
        upcomingExpectedSalary: prefs.upcomingExpectedSalary,
        monthlySplitSummary: prefs.monthlySplitSummary,
      },
      mandatoryNotices,
    };
  }

  public async updatePreferences(
    userId: string,
    patch: Partial<NotificationPreferenceState>,
  ) {
    await this.db.transaction(async (tx) => {
      await this.getOrCreatePrefsInTx(tx, userId);
      await tx
        .update(notificationPreferences)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(notificationPreferences.userId, userId));
    });
    return this.getPreferencesView(userId);
  }

  public async listNotifications(
    userId: string,
    params: { unreadOnly?: boolean; page: number; limit: number },
  ) {
    const offset = (params.page - 1) * params.limit;
    const whereClause = params.unreadOnly
      ? and(eq(notifications.userId, userId), isNull(notifications.readAt))
      : eq(notifications.userId, userId);

    const [items, totalRow, unreadRow] = await Promise.all([
      this.db
        .select()
        .from(notifications)
        .where(whereClause)
        .orderBy(desc(notifications.createdAt))
        .limit(params.limit)
        .offset(offset),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(notifications)
        .where(whereClause),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(notifications)
        .where(and(eq(notifications.userId, userId), isNull(notifications.readAt))),
    ]);

    return {
      items,
      unreadCount: unreadRow[0]?.count ?? 0,
      total: totalRow[0]?.count ?? 0,
      page: params.page,
      limit: params.limit,
    };
  }

  public async markRead(userId: string, notificationId: string): Promise<boolean> {
    const updated = await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.id, notificationId), eq(notifications.userId, userId)))
      .returning({ id: notifications.id });
    return updated.length > 0;
  }

  public async markAllRead(userId: string): Promise<number> {
    const updated = await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
      .returning({ id: notifications.id });
    return updated.length;
  }

  private async getOrCreatePrefsInTx(
    tx: DbTx,
    userId: string,
  ): Promise<NotificationPreferenceState> {
    await tx
      .insert(notificationPreferences)
      .values({ userId, ...DEFAULT_PREFS })
      .onConflictDoNothing({ target: notificationPreferences.userId });

    const [row] = await tx
      .select()
      .from(notificationPreferences)
      .where(eq(notificationPreferences.userId, userId))
      .limit(1);

    return row ?? DEFAULT_PREFS;
  }
}
