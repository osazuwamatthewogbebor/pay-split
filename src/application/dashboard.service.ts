import { and, desc, eq, gte, isNull } from 'drizzle-orm';
import type { AppDatabase } from '../adapters/db/index.js';
import {
  kycVerifications,
  salaryAccounts,
  salaryDeposits,
  splitExecutionItems,
  splitExecutions,
  transactions,
  users,
  wallets,
} from '../adapters/db/schema/index.js';
import { DomainError } from '../domain/errors.js';
import { computeExpectedSalaryDates, getSalaryCycleStatus } from '../domain/schedule.js';
import type { LedgerService } from './ledger.service.js';

export class DashboardService {
  constructor(
    private readonly db: AppDatabase,
    private readonly ledgerService: LedgerService,
  ) {}

  public async getDashboard(userId: string, period: 'month' | '30d' | 'all' = 'month') {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new DomainError('NOT_FOUND', 'User not found', 404);

    const now = new Date();
    const fromDate =
      period === 'month'
        ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
        : period === '30d'
          ? new Date(now.getTime() - 30 * 86_400_000)
          : new Date(0);

    const [kyc, salaryAcc, userWallets, deposits, splits, recentTxns] = await Promise.all([
      this.db.select().from(kycVerifications).where(eq(kycVerifications.userId, userId)).limit(1),
      this.db
        .select()
        .from(salaryAccounts)
        .where(and(eq(salaryAccounts.userId, userId), eq(salaryAccounts.currency, user.currency)))
        .limit(1),
      this.db
        .select()
        .from(wallets)
        .where(and(eq(wallets.userId, userId), isNull(wallets.deletedAt))),
      this.db
        .select()
        .from(salaryDeposits)
        .where(and(eq(salaryDeposits.userId, userId), gte(salaryDeposits.confirmedAt, fromDate)))
        .orderBy(desc(salaryDeposits.confirmedAt)),
      this.db
        .select()
        .from(splitExecutions)
        .where(and(eq(splitExecutions.userId, userId), gte(splitExecutions.createdAt, fromDate)))
        .orderBy(desc(splitExecutions.createdAt)),
      this.db
        .select()
        .from(transactions)
        .where(eq(transactions.userId, userId))
        .orderBy(desc(transactions.createdAt))
        .limit(8),
    ]);

    const salaryLedgerId = await this.db.transaction((tx) =>
      this.ledgerService.getOrCreateUserSalaryAccountInTx(tx, userId, user.currency),
    );
    const salaryRemainingMinor = await this.ledgerService.getAccountBalanceInTx(
      this.db,
      salaryLedgerId,
    );

    const walletSummaries = await Promise.all(
      userWallets.map(async (w) => {
        const bal = await this.ledgerService.getAccountBalanceInTx(this.db, w.ledgerAccountId);
        return {
          id: w.id,
          name: w.name,
          category: w.category,
          accentColor: w.accentColor,
          currency: w.currency,
          availableBalanceMinor: bal.toString(),
          targetAmountMinor: w.targetAmountMinor?.toString() ?? null,
          targetProgressPct:
            w.targetAmountMinor && w.targetAmountMinor > 0n
              ? Math.min(100, Number((bal * 10_000n) / w.targetAmountMinor) / 100)
              : null,
        };
      }),
    );

    const totalWalletBalanceMinor = walletSummaries.reduce(
      (sum, w) => sum + BigInt(w.availableBalanceMinor),
      0n,
    );
    // FR-21: Internal Wallet allocations are NOT counted as new income
    const salaryReceivedForPeriodMinor = deposits.reduce((s, d) => s + d.netCreditedMinor, 0n);

    const settledAllocTxns = await this.db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.status, 'SUCCESS'),
          gte(transactions.createdAt, fromDate),
        ),
      );
    const totalAllocatedForPeriodMinor = settledAllocTxns
      .filter((t) => t.type === 'WALLET_ALLOCATION' || t.type === 'BENEFICIARY_TRANSFER')
      .reduce((s, t) => s + t.principalMinor, 0n);

    const receivedThisCalendarMonth = deposits.some(
      (d) =>
        d.confirmedAt.getUTCFullYear() === now.getUTCFullYear() &&
        d.confirmedAt.getUTCMonth() === now.getUTCMonth(),
    );
    const dates = computeExpectedSalaryDates(user.expectedSalaryDay, now, user.timezone);
    const salaryCycleStatus = getSalaryCycleStatus(
      user.expectedSalaryDay,
      now,
      receivedThisCalendarMonth,
      user.timezone,
    );

    const kycStatus = kyc[0]?.status ?? 'NOT_STARTED';
    const canRunNow = kycStatus === 'APPROVED' && salaryRemainingMinor > 0n;

    return {
      period,
      currency: user.currency,
      salaryAccount: {
        status: salaryAcc[0]?.status ?? 'NOT_STARTED',
        accountNumber: salaryAcc[0]?.accountNumber ?? null,
        accountName: salaryAcc[0]?.accountName ?? null,
        bankName: salaryAcc[0]?.bankName ?? null,
        balanceMinor: salaryRemainingMinor.toString(),
      },
      summary: {
        salaryReceivedForPeriodMinor: salaryReceivedForPeriodMinor.toString(),
        totalSuccessfullyAllocatedMinor: totalAllocatedForPeriodMinor.toString(),
        totalWalletBalanceMinor: totalWalletBalanceMinor.toString(),
        salaryRemainingMinor: salaryRemainingMinor.toString(),
      },
      schedule: {
        expectedSalaryDay: user.expectedSalaryDay,
        timezone: user.timezone,
        isEstimated: true,
        salaryCycleStatus,
        ...dates,
      },
      onboardingPrompt: {
        emailVerified: user.emailVerifiedAt !== null,
        profileCompleted: Boolean(user.countryCode && user.phoneNumber),
        kycStatus,
        salaryAccountProvisioned: salaryAcc[0]?.status === 'PROVISIONED',
      },
      canRunNow,
      eligibleUnallocatedMinor: salaryRemainingMinor.toString(),
      wallets: walletSummaries,
      recentSplits: splits.slice(0, 5).map((s) => ({
        id: s.id,
        triggerType: s.triggerType,
        status: s.status,
        salaryBasisMinor: s.salaryBasisMinor.toString(),
        totalWalletAllocatedMinor: s.totalWalletAllocatedMinor.toString(),
        totalBeneficiaryRequestedMinor: s.totalBeneficiaryRequestedMinor.toString(),
        remainingSalaryMinor: s.remainingSalaryMinor.toString(),
        createdAt: s.createdAt.toISOString(),
      })),
      recentTransactions: recentTxns.map((t) => ({
        id: t.id,
        reference: t.reference,
        type: t.type,
        status: t.status,
        principalMinor: t.principalMinor.toString(),
        totalFeeMinor: t.totalFeeMinor.toString(),
        description: t.description,
        createdAt: t.createdAt.toISOString(),
      })),
    };
  }

  public async getAnalytics(userId: string) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new DomainError('NOT_FOUND', 'User not found', 404);

    const [deposits, allTxns, allItems, userWallets] = await Promise.all([
      this.db.select().from(salaryDeposits).where(eq(salaryDeposits.userId, userId)),
      this.db
        .select()
        .from(transactions)
        .where(and(eq(transactions.userId, userId), eq(transactions.status, 'SUCCESS'))),
      this.db
        .select({ status: splitExecutionItems.status })
        .from(splitExecutionItems)
        .innerJoin(splitExecutions, eq(splitExecutionItems.splitExecutionId, splitExecutions.id))
        .where(eq(splitExecutions.userId, userId)),
      this.db
        .select()
        .from(wallets)
        .where(and(eq(wallets.userId, userId), isNull(wallets.deletedAt))),
    ]);

    const totalConfirmedInflowMinor = deposits.reduce((s, d) => s + d.netCreditedMinor, 0n);
    const totalDistributedMinor = allTxns
      .filter((t) => t.type === 'WALLET_ALLOCATION' || t.type === 'BENEFICIARY_TRANSFER')
      .reduce((s, t) => s + t.principalMinor, 0n);

    const distributionRatioPct =
      totalConfirmedInflowMinor > 0n
        ? Math.min(100, Number((totalDistributedMinor * 10_000n) / totalConfirmedInflowMinor) / 100)
        : 0;

    const totalItems = allItems.length;
    const settledItems = allItems.filter((i) => i.status === 'SUCCESS').length;
    const skippedItems = allItems.filter((i) => i.status === 'SKIPPED_INSUFFICIENT_FUNDS').length;
    const ruleExecutionSuccessRatePct =
      totalItems > 0 ? Math.round((settledItems / totalItems) * 10_000) / 100 : 100;

    let walletTargetsMet = 0;
    let walletTargetsTotal = 0;
    for (const w of userWallets) {
      if (w.targetAmountMinor && w.targetAmountMinor > 0n) {
        walletTargetsTotal += 1;
        const bal = await this.ledgerService.getAccountBalanceInTx(this.db, w.ledgerAccountId);
        if (bal >= w.targetAmountMinor) walletTargetsMet += 1;
      }
    }

    // Monthly cash flow aggregation (YYYY-MM)
    const monthly = new Map<
      string,
      { inflow: bigint; walletAllocated: bigint; beneficiaryDisbursed: bigint }
    >();
    const ensureBucket = (ym: string) => {
      let b = monthly.get(ym);
      if (!b) {
        b = { inflow: 0n, walletAllocated: 0n, beneficiaryDisbursed: 0n };
        monthly.set(ym, b);
      }
      return b;
    };

    for (const d of deposits) {
      const ym = d.confirmedAt.toISOString().slice(0, 7);
      ensureBucket(ym).inflow += d.netCreditedMinor;
    }
    for (const t of allTxns) {
      const ym = t.createdAt.toISOString().slice(0, 7);
      if (t.type === 'WALLET_ALLOCATION') {
        ensureBucket(ym).walletAllocated += t.principalMinor;
      } else if (t.type === 'BENEFICIARY_TRANSFER') {
        ensureBucket(ym).beneficiaryDisbursed += t.principalMinor;
      }
    }

    const monthlyCashFlowSeries = [...monthly.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, v]) => ({
        period,
        inflowMinor: v.inflow.toString(),
        walletAllocatedMinor: v.walletAllocated.toString(),
        beneficiaryDisbursedMinor: v.beneficiaryDisbursed.toString(),
      }));

    return {
      currency: user.currency,
      totalConfirmedInflowMinor: totalConfirmedInflowMinor.toString(),
      inflowCount: deposits.length,
      totalFundsDistributedMinor: totalDistributedMinor.toString(),
      distributionRatioPct,
      ruleExecutionSuccessRatePct,
      settledRuleItems: settledItems,
      skippedRuleItems: skippedItems,
      walletTargetAttainment: {
        metCount: walletTargetsMet,
        totalWithTargets: walletTargetsTotal,
      },
      monthlyCashFlowSeries,
    };
  }
}
