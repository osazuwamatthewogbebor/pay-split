import crypto from 'node:crypto';
import { and, desc, eq, gte, ilike, isNull, lte, or, sql } from 'drizzle-orm';
import type { AppDatabase } from '../adapters/db/index.js';
import {
  adminPayInRuns,
  auditLogs,
  beneficiaries,
  kycVerifications,
  outboxEvents,
  salaryAccounts,
  salaryDeposits,
  splitExecutions,
  splitRules,
  users,
  wallets,
} from '../adapters/db/schema/index.js';
import type { RegionPaymentRouter } from '../adapters/payments/router.js';
import { validateCountryPhone } from '../config/countries.js';
import type { InProcessMetrics } from '../config/metrics.js';
import { DomainError } from '../domain/errors.js';
import type { FeeCalculator } from '../domain/fees.js';
import type { AuditService } from './audit.service.js';
import type { LedgerService } from './ledger.service.js';
import type { SplitExecutionService } from './split-execution.service.js';

export class AdminService {
  constructor(
    private readonly db: AppDatabase,
    private readonly paymentRouter: RegionPaymentRouter,
    private readonly ledgerService: LedgerService,
    private readonly splitExecutionService: SplitExecutionService,
    private readonly feeCalculator: FeeCalculator,
    private readonly auditService: AuditService,
    private readonly metrics: InProcessMetrics,
  ) {}

  public async getOverview() {
    const [allCustomers, kycRows, depositAgg] = await Promise.all([
      this.db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.role, 'CUSTOMER'), isNull(users.closedAt))),
      this.db
        .select({ status: kycVerifications.status })
        .from(kycVerifications)
        .innerJoin(users, eq(kycVerifications.userId, users.id))
        .where(and(eq(users.role, 'CUSTOMER'), isNull(users.closedAt))),
      this.db
        .select({
          totalPaid: sql<string>`COALESCE(SUM(${salaryDeposits.netCreditedMinor}), 0)::text`,
        })
        .from(salaryDeposits),
    ]);

    const verifiedUsers = kycRows.filter((k) => k.status === 'APPROVED').length;
    const pendingVerificationUsers = kycRows.filter(
      (k) => k.status === 'IN_PROGRESS' || k.status === 'PENDING_REVIEW' || k.status === 'ACTION_REQUIRED',
    ).length;
    const totalRegisteredUsers = allCustomers.length;
    const unverifiedUsers = Math.max(0, totalRegisteredUsers - verifiedUsers);

    return {
      totalRegisteredUsers,
      verifiedUsers,
      pendingVerificationUsers,
      unverifiedUsers,
      totalConfirmedSalaryPaidMinor: depositAgg[0]?.totalPaid ?? '0',
      currency: 'NGN',
    };
  }

  public async listUsers(params: {
    q?: string;
    kycStatus?: string;
    eligibleForPayIn?: boolean;
    page: number;
    limit: number;
  }) {
    const conditions = [eq(users.role, 'CUSTOMER'), isNull(users.closedAt)];
    if (params.q && params.q.trim() !== '') {
      const pattern = `%${params.q.trim()}%`;
      const searchCond = or(
        ilike(users.firstName, pattern),
        ilike(users.lastName, pattern),
        ilike(users.email, pattern),
        ilike(users.displayId, pattern),
      );
      if (searchCond) conditions.push(searchCond);
    }

    const rows = await this.db
      .select({
        user: users,
        kycStatus: kycVerifications.status,
        kycTier: kycVerifications.tier,
        salaryAccountStatus: salaryAccounts.status,
        accountNumber: salaryAccounts.accountNumber,
        bankName: salaryAccounts.bankName,
      })
      .from(users)
      .leftJoin(kycVerifications, eq(users.id, kycVerifications.userId))
      .leftJoin(salaryAccounts, eq(users.id, salaryAccounts.userId))
      .where(and(...conditions))
      .orderBy(desc(users.createdAt));

    const filtered = rows
      .map((r) => {
        const kycStatus = r.kycStatus ?? 'NOT_STARTED';
        const dvaStatus = r.salaryAccountStatus ?? 'NOT_STARTED';
        const eligible = kycStatus === 'APPROVED' && dvaStatus === 'PROVISIONED';
        const ineligibilityReason = eligible
          ? null
          : kycStatus !== 'APPROVED'
            ? `KYC status is ${kycStatus} (must be APPROVED)`
            : `Salary collection account status is ${dvaStatus} (must be PROVISIONED)`;

        return {
          id: r.user.id,
          displayId: r.user.displayId,
          firstName: r.user.firstName,
          lastName: r.user.lastName,
          email: r.user.email,
          countryCode: r.user.countryCode,
          currency: r.user.currency,
          emailVerified: r.user.emailVerifiedAt !== null,
          kycStatus,
          kycTier: r.kycTier ?? 'TIER_0',
          salaryAccountStatus: dvaStatus,
          salaryAccountNumberMasked: r.accountNumber ? `******${r.accountNumber.slice(-4)}` : null,
          salaryBankName: r.bankName,
          eligibleForPayIn: eligible,
          ineligibilityReason,
          expectedSalaryDay: r.user.expectedSalaryDay,
          createdAt: r.user.createdAt.toISOString(),
        };
      })
      .filter((u) => (params.kycStatus ? u.kycStatus === params.kycStatus.toUpperCase() : true))
      .filter((u) =>
        params.eligibleForPayIn !== undefined ? u.eligibleForPayIn === params.eligibleForPayIn : true,
      );

    const start = (params.page - 1) * params.limit;
    return {
      items: filtered.slice(start, start + params.limit),
      total: filtered.length,
      page: params.page,
      limit: params.limit,
    };
  }

  public async getUserDetail(userId: string) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new DomainError('NOT_FOUND', 'User not found', 404);

    const [kyc, salaryAcc, userWallets, userBeneficiaries, userRules, deposits, splits] =
      await Promise.all([
        this.db.select().from(kycVerifications).where(eq(kycVerifications.userId, userId)).limit(1),
        this.db.select().from(salaryAccounts).where(eq(salaryAccounts.userId, userId)).limit(1),
        this.db.select().from(wallets).where(eq(wallets.userId, userId)),
        this.db.select().from(beneficiaries).where(eq(beneficiaries.userId, userId)),
        this.db.select().from(splitRules).where(eq(splitRules.userId, userId)),
        this.db
          .select()
          .from(salaryDeposits)
          .where(eq(salaryDeposits.userId, userId))
          .orderBy(desc(salaryDeposits.confirmedAt))
          .limit(20),
        this.db
          .select()
          .from(splitExecutions)
          .where(eq(splitExecutions.userId, userId))
          .orderBy(desc(splitExecutions.createdAt))
          .limit(20),
      ]);

    const kycStatus = kyc[0]?.status ?? 'NOT_STARTED';
    const dvaStatus = salaryAcc[0]?.status ?? 'NOT_STARTED';
    const eligibleForPayIn = kycStatus === 'APPROVED' && dvaStatus === 'PROVISIONED';

    const salaryLedgerId = await this.db.transaction((tx) =>
      this.ledgerService.getOrCreateUserSalaryAccountInTx(tx, userId, user.currency),
    );
    const salaryBalanceMinor = await this.ledgerService.getAccountBalanceInTx(this.db, salaryLedgerId);

    const walletsWithBal = await Promise.all(
      userWallets.map(async (w) => {
        const bal = await this.ledgerService.getAccountBalanceInTx(this.db, w.ledgerAccountId);
        return {
          id: w.id,
          name: w.name,
          category: w.category,
          currency: w.currency,
          balanceMinor: bal.toString(),
          targetAmountMinor: w.targetAmountMinor?.toString() ?? null,
          deletedAt: w.deletedAt?.toISOString() ?? null,
        };
      }),
    );

    return {
      user: {
        id: user.id,
        displayId: user.displayId,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        countryCode: user.countryCode,
        currency: user.currency,
        emailVerified: user.emailVerifiedAt !== null,
        expectedSalaryDay: user.expectedSalaryDay,
        createdAt: user.createdAt.toISOString(),
      },
      kyc: {
        status: kycStatus,
        identityStatus: kyc[0]?.identityStatus ?? 'NOT_STARTED',
        livenessStatus: kyc[0]?.livenessStatus ?? 'NOT_STARTED',
        tier: kyc[0]?.tier ?? 'TIER_0',
        identityMethod: kyc[0]?.identityMethod ?? null,
        maskedIdentifier: kyc[0]?.identifierLast4 ? `*******${kyc[0].identifierLast4}` : null,
      },
      salaryAccount: {
        id: salaryAcc[0]?.id ?? null,
        status: dvaStatus,
        accountNumber: salaryAcc[0]?.accountNumber ?? null,
        accountName: salaryAcc[0]?.accountName ?? null,
        bankName: salaryAcc[0]?.bankName ?? null,
        balanceMinor: salaryBalanceMinor.toString(),
      },
      eligibleForPayIn,
      wallets: walletsWithBal,
      beneficiaries: userBeneficiaries.map((b) => ({
        id: b.id,
        name: b.name,
        category: b.category,
        bankName: b.bankName,
        accountNumberMasked: b.accountNumberMasked,
        accountName: b.accountName,
        deletedAt: b.deletedAt?.toISOString() ?? null,
      })),
      splitRules: userRules.map((r) => ({
        id: r.id,
        ruleName: r.ruleName,
        destinationType: r.destinationType,
        destinationId: r.destinationId,
        allocationMethod: r.allocationMethod,
        allocationValue: r.allocationValue.toString(),
        priority: r.priority,
        status: r.status,
      })),
      salaryDeposits: deposits.map((d) => ({
        id: d.id,
        providerReference: d.providerReference,
        channel: d.channel,
        grossAmountMinor: d.grossAmountMinor.toString(),
        netCreditedMinor: d.netCreditedMinor.toString(),
        isAdminTest: d.isAdminTest,
        confirmedAt: d.confirmedAt.toISOString(),
      })),
      splitExecutions: splits.map((s) => ({
        id: s.id,
        triggerType: s.triggerType,
        status: s.status,
        salaryBasisMinor: s.salaryBasisMinor.toString(),
        remainingSalaryMinor: s.remainingSalaryMinor.toString(),
        createdAt: s.createdAt.toISOString(),
      })),
    };
  }

  public async listSalaryTransactions(params: {
    userId?: string;
    from?: Date;
    to?: Date;
    page: number;
    limit: number;
  }) {
    const conditions = [];
    if (params.userId) conditions.push(eq(salaryDeposits.userId, params.userId));
    if (params.from) conditions.push(gte(salaryDeposits.confirmedAt, params.from));
    if (params.to) conditions.push(lte(salaryDeposits.confirmedAt, params.to));

    const offset = (params.page - 1) * params.limit;
    const rows = await this.db
      .select({
        deposit: salaryDeposits,
        userEmail: users.email,
        userName: sql<string>`${users.firstName} || ' ' || ${users.lastName}`,
      })
      .from(salaryDeposits)
      .innerJoin(users, eq(salaryDeposits.userId, users.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(salaryDeposits.confirmedAt))
      .limit(params.limit)
      .offset(offset);

    return {
      items: rows.map((r) => ({
        id: r.deposit.id,
        userId: r.deposit.userId,
        userEmail: r.userEmail,
        userName: r.userName,
        currency: r.deposit.currency,
        provider: r.deposit.provider,
        providerReference: r.deposit.providerReference,
        channel: r.deposit.channel,
        grossAmountMinor: r.deposit.grossAmountMinor.toString(),
        providerFeeMinor: r.deposit.providerFeeMinor.toString(),
        platformFeeMinor: r.deposit.platformFeeMinor.toString(),
        netCreditedMinor: r.deposit.netCreditedMinor.toString(),
        isAdminTest: r.deposit.isAdminTest,
        confirmedAt: r.deposit.confirmedAt.toISOString(),
      })),
      page: params.page,
      limit: params.limit,
    };
  }

  public async previewAdminPayIn(targetUserId: string, targetSalaryMinor: bigint) {
    const detail = await this.getUserDetail(targetUserId);
    if (!detail.eligibleForPayIn) {
      throw new DomainError(
        'USER_NOT_ELIGIBLE_FOR_PAYIN',
        'Only verified users with a provisioned salary account are eligible for salary pay-in',
        422,
      );
    }

    const quote = this.feeCalculator.quoteInboundCheckoutGrossUp(targetSalaryMinor);
    const activeRules = detail.splitRules.filter((r) => r.status === 'ACTIVE');

    return {
      targetUser: {
        id: detail.user.id,
        email: detail.user.email,
        salaryAccount: detail.salaryAccount,
      },
      activeSplitRules: activeRules,
      paymentBreakdown: {
        currency: quote.currency,
        targetSalaryCreditMinor: quote.principalMinor.toString(),
        platformFeeMinor: quote.platformFeeMinor.toString(),
        estimatedProviderFeeMinor: quote.providerFeeMinor.toString(),
        grossChargeMinor: quote.grossDebitMinor.toString(),
      },
    };
  }

  public async initiateAdminPayIn(params: {
    adminUserId: string;
    targetUserId: string;
    targetSalaryMinor: bigint;
    mode: 'sandbox_bank_charge' | 'checkout';
  }) {
    const detail = await this.getUserDetail(params.targetUserId);
    const salaryAccountId = detail.salaryAccount.id;
    if (!detail.eligibleForPayIn || !salaryAccountId) {
      throw new DomainError(
        'USER_NOT_ELIGIBLE_FOR_PAYIN',
        'Only verified users with a provisioned salary account are eligible for salary pay-in',
        422,
      );
    }

    const quote = this.feeCalculator.quoteInboundCheckoutGrossUp(params.targetSalaryMinor);
    const reference = `ADMPAY-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const runId = crypto.randomUUID();
    const adapter = this.paymentRouter.resolveForCountry(detail.user.countryCode ?? 'NG');

    const metadata = {
      type: 'salary_payin',
      userId: detail.user.id,
      salaryAccountId,
      adminUserId: params.adminUserId,
      adminPayInRunId: runId,
      targetSalaryMinor: quote.principalMinor.toString(),
      platformFeeMinor: quote.platformFeeMinor.toString(),
    };

    const initRes =
      params.mode === 'sandbox_bank_charge'
        ? await adapter.initiateSandboxBankCharge({
            email: detail.user.email,
            amountMinor: quote.grossDebitMinor,
            reference,
            metadata,
          })
        : await adapter.initializeCheckoutPayIn({
            email: detail.user.email,
            amountMinor: quote.grossDebitMinor,
            reference,
            metadata,
          });

    await this.db.transaction(async (tx) => {
      await tx.insert(adminPayInRuns).values({
        id: runId,
        adminUserId: params.adminUserId,
        targetUserId: detail.user.id,
        salaryAccountId,
        currency: quote.currency,
        mode: params.mode,
        targetSalaryMinor: quote.principalMinor,
        platformFeeMinor: quote.platformFeeMinor,
        estimatedProviderFeeMinor: quote.providerFeeMinor,
        grossChargeMinor: quote.grossDebitMinor,
        providerReference: initRes.providerReference,
        authorizationUrl: initRes.authorizationUrl ?? null,
        status: initRes.status === 'success' ? 'PENDING' : 'INITIATED',
      });

      await this.auditService.logInTx(tx, {
        actorUserId: params.adminUserId,
        action: 'ADMIN_PAYIN_INITIATED',
        resourceType: 'admin_payin_run',
        resourceId: runId,
        metadata: {
          targetUserId: detail.user.id,
          mode: params.mode,
          providerReference: initRes.providerReference,
          targetSalaryMinor: quote.principalMinor.toString(),
        },
      });
    });

    // If instant sandbox charge already succeeded at Paystack, confirm & trigger split immediately
    let verifyResult: { confirmed: boolean; splitExecutionId?: string | null } | null = null;
    if (initRes.status === 'success') {
      verifyResult = await this.splitExecutionService.confirmPayInByReference(
        adapter.providerName,
        initRes.providerReference,
      );
    }

    return {
      runId,
      providerReference: initRes.providerReference,
      mode: params.mode,
      authorizationUrl: initRes.authorizationUrl ?? null,
      status: verifyResult?.confirmed ? 'CONFIRMED' : 'PENDING',
      splitExecutionId: verifyResult?.splitExecutionId ?? null,
      paymentBreakdown: {
        targetSalaryCreditMinor: quote.principalMinor.toString(),
        platformFeeMinor: quote.platformFeeMinor.toString(),
        estimatedProviderFeeMinor: quote.providerFeeMinor.toString(),
        grossChargeMinor: quote.grossDebitMinor.toString(),
      },
    };
  }

  public async verifyAdminPayIn(reference: string) {
    const [run] = await this.db
      .select()
      .from(adminPayInRuns)
      .where(eq(adminPayInRuns.providerReference, reference))
      .limit(1);
    if (!run) throw new DomainError('NOT_FOUND', 'Admin pay-in run not found', 404);

    const [user] = await this.db.select().from(users).where(eq(users.id, run.targetUserId)).limit(1);
    const adapter = this.paymentRouter.resolveForCountry(user?.countryCode ?? 'NG');
    return this.splitExecutionService.confirmPayInByReference(adapter.providerName, reference);
  }

  public async listAdminPayInRuns(page: number, limit: number) {
    const offset = (page - 1) * limit;
    const rows = await this.db
      .select()
      .from(adminPayInRuns)
      .orderBy(desc(adminPayInRuns.createdAt))
      .limit(limit)
      .offset(offset);

    return {
      items: rows.map((r) => ({
        id: r.id,
        adminUserId: r.adminUserId,
        targetUserId: r.targetUserId,
        currency: r.currency,
        mode: r.mode,
        targetSalaryMinor: r.targetSalaryMinor.toString(),
        platformFeeMinor: r.platformFeeMinor.toString(),
        estimatedProviderFeeMinor: r.estimatedProviderFeeMinor.toString(),
        grossChargeMinor: r.grossChargeMinor.toString(),
        providerReference: r.providerReference,
        status: r.status,
        splitExecutionId: r.splitExecutionId,
        createdAt: r.createdAt.toISOString(),
      })),
      page,
      limit,
    };
  }

  public async getAdminPayInRunDetail(runId: string) {
    const [run] = await this.db
      .select()
      .from(adminPayInRuns)
      .where(eq(adminPayInRuns.id, runId))
      .limit(1);
    if (!run) throw new DomainError('NOT_FOUND', 'Admin pay-in run not found', 404);

    const splitDetail = run.splitExecutionId
      ? await this.splitExecutionService.getExecutionDetail(run.targetUserId, run.splitExecutionId)
      : null;

    return {
      run: {
        ...run,
        targetSalaryMinor: run.targetSalaryMinor.toString(),
        platformFeeMinor: run.platformFeeMinor.toString(),
        estimatedProviderFeeMinor: run.estimatedProviderFeeMinor.toString(),
        grossChargeMinor: run.grossChargeMinor.toString(),
        createdAt: run.createdAt.toISOString(),
        updatedAt: run.updatedAt.toISOString(),
      },
      splitExecution: splitDetail,
    };
  }

  public async getAdminProfile(adminId: string) {
    const [u] = await this.db.select().from(users).where(eq(users.id, adminId)).limit(1);
    if (!u) throw new DomainError('NOT_FOUND', 'Admin not found', 404);
    return {
      id: u.id,
      displayId: u.displayId,
      firstName: u.firstName,
      lastName: u.lastName,
      email: u.email,
      phoneNumber: u.phoneNumber,
      role: u.role,
      createdAt: u.createdAt.toISOString(),
    };
  }

  public async updateAdminProfile(
    adminId: string,
    input: { firstName?: string; lastName?: string; phoneNumber?: string },
  ) {
    const [u] = await this.db.select().from(users).where(eq(users.id, adminId)).limit(1);
    if (!u) throw new DomainError('NOT_FOUND', 'Admin not found', 404);

    const normalizedPhone =
      input.phoneNumber !== undefined
        ? validateCountryPhone(u.countryCode ?? 'NG', input.phoneNumber)
        : undefined;

    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          ...(input.firstName !== undefined ? { firstName: input.firstName.trim() } : {}),
          ...(input.lastName !== undefined ? { lastName: input.lastName.trim() } : {}),
          ...(normalizedPhone !== undefined ? { phoneNumber: normalizedPhone } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, adminId));

      await this.auditService.logInTx(tx, {
        actorUserId: adminId,
        actorRole: u.role,
        action: 'ADMIN_PROFILE_UPDATED',
        resourceType: 'admin_profile',
        resourceId: adminId,
      });
    });

    return this.getAdminProfile(adminId);
  }

  public async listAuditLogs(params: {
    actorUserId?: string;
    action?: string;
    page: number;
    limit: number;
  }) {
    const conditions = [];
    if (params.actorUserId) conditions.push(eq(auditLogs.actorUserId, params.actorUserId));
    if (params.action) conditions.push(eq(auditLogs.action, params.action));
    const offset = (params.page - 1) * params.limit;

    const rows = await this.db
      .select()
      .from(auditLogs)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(auditLogs.createdAt))
      .limit(params.limit)
      .offset(offset);

    return { items: rows, page: params.page, limit: params.limit };
  }

  public async getSystemMetrics() {
    const [deadOutbox] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(outboxEvents)
      .where(eq(outboxEvents.status, 'DEAD'));

    const [pendingOutbox] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(outboxEvents)
      .where(eq(outboxEvents.status, 'PENDING'));

    return {
      ...this.metrics.snapshot(),
      outboxPendingCount: pendingOutbox?.count ?? 0,
      outboxDeadCount: deadOutbox?.count ?? 0,
    };
  }
}
