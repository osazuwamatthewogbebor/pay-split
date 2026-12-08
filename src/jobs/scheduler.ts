import cron from 'node-cron';
import type pino from 'pino';
import { and, eq, gte, isNotNull, isNull, lte } from 'drizzle-orm';
import type { AppDatabase } from '../adapters/db/index.js';
import { salaryDeposits, transactions, users } from '../adapters/db/schema/index.js';
import type { AuthService } from '../application/auth.service.js';
import type { NotificationService } from '../application/notification.service.js';
import { formatMinorCurrency } from '../domain/money.js';
import { computeExpectedSalaryDates } from '../domain/schedule.js';

export class PaySplitScheduler {
  private tasks: cron.ScheduledTask[] = [];

  constructor(
    private readonly db: AppDatabase,
    private readonly authService: AuthService,
    private readonly notificationService: NotificationService,
    private readonly logger: pino.Logger,
  ) {}

  public start(): void {
    // Daily 08:00 UTC: upcoming expected salary reminder (2 days before) + stale token cleanup
    const dailyTask = cron.schedule('0 8 * * *', () => {
      void this.runDailyMaintenance().catch((err: unknown) => {
        this.logger.error({ err }, 'Daily scheduler task failed');
      });
    });

    // Monthly 1st 08:30 UTC: Monthly Split Summary transactional emails (FR-24)
    const monthlyTask = cron.schedule('30 8 1 * *', () => {
      void this.sendMonthlySummaries().catch((err: unknown) => {
        this.logger.error({ err }, 'Monthly summary scheduler failed');
      });
    });

    this.tasks = [dailyTask, monthlyTask];
  }

  public stop(): void {
    for (const t of this.tasks) {
      t.stop();
    }
    this.tasks = [];
  }

  public async runDailyMaintenance(): Promise<void> {
    await this.authService.cleanupStaleRecords();

    const activeUsers = await this.db
      .select()
      .from(users)
      .where(
        and(
          eq(users.role, 'CUSTOMER'),
          isNull(users.closedAt),
          isNotNull(users.expectedSalaryDay),
        ),
      );

    const now = new Date();
    const twoDaysLater = new Date(now.getTime() + 2 * 86_400_000).toISOString().slice(0, 10);

    for (const u of activeUsers) {
      const dates = computeExpectedSalaryDates(u.expectedSalaryDay, now, u.timezone);
      if (dates.nextExpectedSalaryDate && dates.nextExpectedSalaryDate === twoDaysLater) {
        const expectedDate = dates.nextExpectedSalaryDate;
        await this.db.transaction((tx) =>
          this.notificationService.enqueueInSavepoint(tx, {
            userId: u.id,
            toEmail: u.email,
            firstName: u.firstName,
            eventType: 'UPCOMING_EXPECTED_SALARY',
            dedupeKey: `upcoming:${u.id}:${expectedDate}`,
            title: 'Expected salary coming up',
            body: `Your expected salary date (${expectedDate}) is in 2 days.`,
            templateData: { expectedDate },
          }),
        );
      }
    }
    this.notificationService.wakeOutbox();
  }

  public async sendMonthlySummaries(): Promise<void> {
    const now = new Date();
    const prevMonthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0, 23, 59, 59));
    const prevMonthStart = new Date(Date.UTC(prevMonthEnd.getUTCFullYear(), prevMonthEnd.getUTCMonth(), 1));
    const monthLabel = prevMonthStart.toISOString().slice(0, 7);

    const activeUsers = await this.db
      .select()
      .from(users)
      .where(and(eq(users.role, 'CUSTOMER'), isNull(users.closedAt)));

    for (const u of activeUsers) {
      const [deposits, txns] = await Promise.all([
        this.db
          .select()
          .from(salaryDeposits)
          .where(
            and(
              eq(salaryDeposits.userId, u.id),
              gte(salaryDeposits.confirmedAt, prevMonthStart),
              lte(salaryDeposits.confirmedAt, prevMonthEnd),
            ),
          ),
        this.db
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.userId, u.id),
              eq(transactions.status, 'SUCCESS'),
              gte(transactions.createdAt, prevMonthStart),
              lte(transactions.createdAt, prevMonthEnd),
            ),
          ),
      ]);

      if (deposits.length === 0 && txns.length === 0) continue;

      const totalReceived = deposits.reduce((s, d) => s + d.netCreditedMinor, 0n);
      const totalWallets = txns
        .filter((t) => t.type === 'WALLET_ALLOCATION')
        .reduce((s, t) => s + t.principalMinor, 0n);
      const totalBeneficiaries = txns
        .filter((t) => t.type === 'BENEFICIARY_TRANSFER')
        .reduce((s, t) => s + t.principalMinor, 0n);
      const remaining = totalReceived - totalWallets - totalBeneficiaries;

      await this.db.transaction((tx) =>
        this.notificationService.enqueueInSavepoint(tx, {
          userId: u.id,
          toEmail: u.email,
          firstName: u.firstName,
          eventType: 'MONTHLY_SPLIT_SUMMARY',
          dedupeKey: `monthly:${u.id}:${monthLabel}`,
          title: `Monthly Split Summary — ${monthLabel}`,
          body: `Received ${formatMinorCurrency(totalReceived, u.currency)}, Saved ${formatMinorCurrency(totalWallets, u.currency)}.`,
          templateData: {
            monthLabel,
            totalReceivedFormatted: formatMinorCurrency(totalReceived, u.currency),
            totalWalletsFormatted: formatMinorCurrency(totalWallets, u.currency),
            totalBeneficiariesFormatted: formatMinorCurrency(totalBeneficiaries, u.currency),
            remainingFormatted: formatMinorCurrency(remaining > 0n ? remaining : 0n, u.currency),
          },
        }),
      );
    }
    this.notificationService.wakeOutbox();
  }
}
