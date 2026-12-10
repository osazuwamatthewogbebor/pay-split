import { and, desc, eq } from 'drizzle-orm';
import type { AppDatabase } from '../adapters/db/index.js';
import { salaryAccounts, salaryDeposits, users } from '../adapters/db/schema/index.js';
import type { RegionPaymentRouter } from '../adapters/payments/router.js';
import { DomainError } from '../domain/errors.js';
import { computeExpectedSalaryDates, getSalaryCycleStatus } from '../domain/schedule.js';
import type { AuditService } from './audit.service.js';
import type { LedgerService } from './ledger.service.js';
import type { SplitExecutionService } from './split-execution.service.js';

export class SalaryAccountService {
  constructor(
    private readonly db: AppDatabase,
    private readonly paymentRouter: RegionPaymentRouter,
    private readonly ledgerService: LedgerService,
    private readonly auditService: AuditService,
    private readonly splitExecutionService: SplitExecutionService,
  ) {}

  public async getSalaryAccount(userId: string) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new DomainError('NOT_FOUND', 'User not found', 404);

    const [acc] = await this.db
      .select()
      .from(salaryAccounts)
      .where(and(eq(salaryAccounts.userId, userId), eq(salaryAccounts.currency, user.currency)))
      .limit(1);

    const ledgerId = await this.db.transaction((tx) =>
      this.ledgerService.getOrCreateUserSalaryAccountInTx(tx, userId, user.currency),
    );
    const balanceMinor = await this.ledgerService.getAccountBalanceInTx(this.db, ledgerId);

    const [latestDeposit] = await this.db
      .select({ confirmedAt: salaryDeposits.confirmedAt })
      .from(salaryDeposits)
      .where(eq(salaryDeposits.userId, userId))
      .orderBy(desc(salaryDeposits.confirmedAt))
      .limit(1);

    const now = new Date();
    const receivedThisMonth =
      latestDeposit !== undefined &&
      latestDeposit.confirmedAt.getUTCFullYear() === now.getUTCFullYear() &&
      latestDeposit.confirmedAt.getUTCMonth() === now.getUTCMonth();

    const dates = computeExpectedSalaryDates(user.expectedSalaryDay, now, user.timezone);
    const salaryCycleStatus = getSalaryCycleStatus(
      user.expectedSalaryDay,
      now,
      receivedThisMonth,
      user.timezone,
    );

    return {
      id: acc?.id ?? null,
      currency: user.currency,
      status: acc?.status ?? 'NOT_STARTED',
      accountNumber: acc?.accountNumber ?? null,
      accountName: acc?.accountName ?? null,
      bankName: acc?.bankName ?? null,
      bankCode: acc?.bankCode ?? null,
      balanceMinor: balanceMinor.toString(),
      expectedSalaryDay: user.expectedSalaryDay,
      timezone: user.timezone,
      salaryCycleStatus,
      ...dates,
      provisionedAt: acc?.provisionedAt?.toISOString() ?? null,
      failureReason: acc?.failureReason ?? null,
    };
  }

  public async provision(userId: string) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new DomainError('NOT_FOUND', 'User not found', 404);
    if (!user.countryCode || !user.phoneNumber) {
      throw new DomainError('VALIDATION_ERROR', 'Country and phone number are required', 400);
    }

    const [existing] = await this.db
      .select()
      .from(salaryAccounts)
      .where(and(eq(salaryAccounts.userId, userId), eq(salaryAccounts.currency, user.currency)))
      .limit(1);

    if (existing?.status === 'PROVISIONED') {
      return this.getSalaryAccount(userId);
    }

    const adapter = this.paymentRouter.resolveForCountry(user.countryCode);
    try {
      const provisioned = await adapter.provisionVirtualAccount({
        userId,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        phoneNumber: user.phoneNumber,
      });

      await this.db.transaction(async (tx) => {
        await tx
          .insert(salaryAccounts)
          .values({
            userId,
            currency: user.currency,
            provider: provisioned.provider,
            providerCustomerCode: provisioned.customerCode,
            providerAccountId: provisioned.accountId,
            accountNumber: provisioned.accountNumber,
            accountName: provisioned.accountName,
            bankName: provisioned.bankName,
            bankCode: provisioned.bankCode,
            status: provisioned.status,
            provisionedAt: provisioned.status === 'PROVISIONED' ? new Date() : null,
          })
          .onConflictDoUpdate({
            target: [salaryAccounts.userId, salaryAccounts.currency],
            set: {
              providerCustomerCode: provisioned.customerCode,
              providerAccountId: provisioned.accountId,
              accountNumber: provisioned.accountNumber,
              accountName: provisioned.accountName,
              bankName: provisioned.bankName,
              bankCode: provisioned.bankCode,
              status: provisioned.status,
              failureReason: null,
              provisionedAt: provisioned.status === 'PROVISIONED' ? new Date() : null,
              updatedAt: new Date(),
            },
          });

        await this.auditService.logInTx(tx, {
          actorUserId: userId,
          actorRole: user.role,
          action: 'SALARY_ACCOUNT_PROVISIONED',
          resourceType: 'salary_account',
          resourceId: provisioned.accountNumber,
          metadata: { bankName: provisioned.bankName, provider: provisioned.provider },
        });
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Provisioning failed';
      await this.db
        .update(salaryAccounts)
        .set({ status: 'FAILED', failureReason: msg, updatedAt: new Date() })
        .where(and(eq(salaryAccounts.userId, userId), eq(salaryAccounts.currency, user.currency)));
      throw err;
    }

    return this.getSalaryAccount(userId);
  }

  public async simulateSandboxSalaryDeposit(params: {
    userId: string;
    amountMinor: bigint;
    narration?: string;
  }): Promise<{ reference: string; status: string; accountNumber: string; amountMinor: string }> {
    const [user] = await this.db.select().from(users).where(eq(users.id, params.userId)).limit(1);
    if (!user) throw new DomainError('NOT_FOUND', 'User not found', 404);

    const [acc] = await this.db
      .select()
      .from(salaryAccounts)
      .where(and(eq(salaryAccounts.userId, params.userId), eq(salaryAccounts.currency, user.currency)))
      .limit(1);
    if (!acc || acc.status !== 'PROVISIONED' || !acc.accountNumber) {
      throw new DomainError('VALIDATION_ERROR', 'Provision a salary account before simulating a salary deposit', 400);
    }

    const adapter = this.paymentRouter.resolveForCountry(user.countryCode ?? 'NG');
    const reference = `SAL_SIM_${String(Date.now())}_${crypto.randomUUID().slice(0, 8)}`;
    const initRes = await adapter.initiateSandboxBankCharge({
      email: user.email,
      amountMinor: params.amountMinor,
      reference,
      metadata: {
        purpose: 'SALARY_DEPOSIT',
        userId: user.id,
        salaryAccountId: acc.id,
        accountNumber: acc.accountNumber,
        narration: params.narration ?? 'MONTHLY SALARY PAYMENT',
      },
    });

    if (initRes.status === 'success') {
      await this.splitExecutionService.confirmPayInByReference(adapter.providerName, initRes.providerReference);
    }

    return {
      reference: initRes.providerReference,
      status: initRes.status,
      accountNumber: acc.accountNumber,
      amountMinor: params.amountMinor.toString(),
    };
  }

  public async requery(userId: string): Promise<{ requested: true }> {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user || !user.countryCode) throw new DomainError('NOT_FOUND', 'User not found', 404);

    const [acc] = await this.db
      .select()
      .from(salaryAccounts)
      .where(and(eq(salaryAccounts.userId, userId), eq(salaryAccounts.currency, user.currency)))
      .limit(1);

    if (!acc || acc.status !== 'PROVISIONED' || !acc.accountNumber) {
      throw new DomainError('VALIDATION_ERROR', 'Salary account is not provisioned yet', 400);
    }

    const adapter = this.paymentRouter.resolveForCountry(user.countryCode);
    await adapter.requeryVirtualAccount({
      accountNumber: acc.accountNumber,
      providerSlug: acc.bankCode ?? 'test-bank',
    });
    return { requested: true };
  }
}
