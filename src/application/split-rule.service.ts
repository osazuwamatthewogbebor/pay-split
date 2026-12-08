import { and, asc, desc, eq, ilike, isNull, ne } from 'drizzle-orm';
import type { AppDatabase } from '../adapters/db/index.js';
import {
  beneficiaries,
  kycVerifications,
  salaryAccounts,
  salaryDeposits,
  splitExecutionItems,
  splitRules,
  wallets,
} from '../adapters/db/schema/index.js';
import { DomainError } from '../domain/errors.js';
import type { FeeCalculator } from '../domain/fees.js';
import {
  sortSplitRulesDeterministically,
  validateActivePercentageTotal,
  type AllocationMethod,
  type DestinationType,
} from '../domain/split-engine.js';
import type { AuditService } from './audit.service.js';
import type { LedgerService } from './ledger.service.js';

export type RuleOperationalStatus =
  | 'OPERATIONAL'
  | 'BLOCKED_KYC_REQUIRED'
  | 'BLOCKED_SALARY_ACCOUNT_NOT_PROVISIONED'
  | 'PAUSED_BY_USER'
  | 'DRAFT_NOT_ACTIVATED';

export class SplitRuleService {
  constructor(
    private readonly db: AppDatabase,
    private readonly ledgerService: LedgerService,
    private readonly feeCalculator: FeeCalculator,
    private readonly auditService: AuditService,
  ) {}

  public async listRules(
    userId: string,
    params: { status?: 'all' | 'active' | 'paused' | 'draft'; q?: string },
  ) {
    const conditions = [
      eq(splitRules.userId, userId),
      isNull(splitRules.deletedAt),
      ne(splitRules.status, 'ARCHIVED'),
    ];
    if (params.status && params.status !== 'all') {
      const upper = params.status.toUpperCase() as 'ACTIVE' | 'PAUSED' | 'DRAFT';
      conditions.push(eq(splitRules.status, upper));
    }
    if (params.q && params.q.trim() !== '') {
      conditions.push(ilike(splitRules.ruleName, `%${params.q.trim()}%`));
    }

    const [rules, userWallets, userBeneficiaries, kyc, salaryAcc, latestDeposit] = await Promise.all([
      this.db
        .select()
        .from(splitRules)
        .where(and(...conditions))
        .orderBy(asc(splitRules.priority), asc(splitRules.createdAt), asc(splitRules.id)),
      this.db.select().from(wallets).where(eq(wallets.userId, userId)),
      this.db.select().from(beneficiaries).where(eq(beneficiaries.userId, userId)),
      this.db.select().from(kycVerifications).where(eq(kycVerifications.userId, userId)).limit(1),
      this.db.select().from(salaryAccounts).where(eq(salaryAccounts.userId, userId)).limit(1),
      this.db
        .select()
        .from(salaryDeposits)
        .where(eq(salaryDeposits.userId, userId))
        .orderBy(desc(salaryDeposits.confirmedAt))
        .limit(1),
    ]);

    const walletMap = new Map(userWallets.map((w) => [w.id, w]));
    const beneficiaryMap = new Map(userBeneficiaries.map((b) => [b.id, b]));
    const kycApproved = kyc[0]?.status === 'APPROVED';
    const dvaProvisioned = salaryAcc[0]?.status === 'PROVISIONED';

    const salaryLedgerId = await this.db.transaction((tx) =>
      this.ledgerService.getOrCreateUserSalaryAccountInTx(tx, userId, salaryAcc[0]?.currency ?? 'NGN'),
    );
    const salaryBalanceMinor = await this.ledgerService.getAccountBalanceInTx(this.db, salaryLedgerId);
    const baselineMinor = latestDeposit[0]?.netCreditedMinor ?? salaryBalanceMinor;

    const mapped = sortSplitRulesDeterministically(rules).map((r) => {
      const destName =
        r.destinationType === 'WALLET'
          ? (walletMap.get(r.destinationId)?.name ?? 'Wallet')
          : (beneficiaryMap.get(r.destinationId)?.name ?? 'Beneficiary');
      const operationalStatus = this.computeOperationalStatus(r.status, kycApproved, dvaProvisioned);

      return {
        id: r.id,
        ruleName: r.ruleName,
        destinationType: r.destinationType,
        destinationId: r.destinationId,
        destinationName: destName,
        currency: r.currency,
        allocationMethod: r.allocationMethod,
        allocationValue: r.allocationValue.toString(),
        priority: r.priority,
        status: r.status,
        operationalStatus,
        estimatedFeeBreakdown:
          r.allocationMethod === 'FIXED' ? this.estimateFee(r.destinationType, r.allocationValue) : null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      };
    });

    const activeTotalPctBps = rules
      .filter((r) => r.status === 'ACTIVE' && r.allocationMethod === 'PERCENTAGE')
      .reduce((acc, r) => acc + r.allocationValue, 0n);

    return {
      rules: mapped,
      summary: {
        baselineSalaryMinor: baselineMinor.toString(),
        unallocatedBalanceMinor: salaryBalanceMinor.toString(),
        activePercentageTotalBps: activeTotalPctBps.toString(),
      },
    };
  }

  public async createRule(
    userId: string,
    input: {
      ruleName: string;
      destinationType: DestinationType;
      destinationId: string;
      allocationMethod: AllocationMethod;
      allocationValue: bigint;
      priority: number;
    },
  ) {
    if (input.allocationValue <= 0n) {
      throw new DomainError('VALIDATION_ERROR', 'Allocation value must be positive', 400);
    }
    if (input.allocationMethod === 'PERCENTAGE' && input.allocationValue > 10_000n) {
      throw new DomainError('VALIDATION_ERROR', 'Percentage cannot exceed 100% (10000 bps)', 400);
    }
    if (input.priority < 1 || input.priority > 10) {
      throw new DomainError('VALIDATION_ERROR', 'Priority must be between 1 and 10', 400);
    }

    const [existingRule] = await this.db
      .select({ id: splitRules.id })
      .from(splitRules)
      .where(
        and(
          eq(splitRules.userId, userId),
          eq(splitRules.destinationType, input.destinationType),
          eq(splitRules.destinationId, input.destinationId),
          isNull(splitRules.deletedAt),
          ne(splitRules.status, 'ARCHIVED'),
        ),
      )
      .limit(1);

    if (existingRule) {
      throw new DomainError(
        'RULE_ALREADY_EXISTS',
        'This destination already has a split rule. Reconfigure the existing rule instead.',
        409,
        { existingRuleId: existingRule.id },
      );
    }

    const dest = await this.resolveOwnedDestination(userId, input.destinationType, input.destinationId);

    const [created] = await this.db
      .insert(splitRules)
      .values({
        userId,
        currency: dest.currency,
        ruleName: input.ruleName.trim(),
        destinationType: input.destinationType,
        destinationId: input.destinationId,
        allocationMethod: input.allocationMethod,
        allocationValue: input.allocationValue,
        priority: input.priority,
        status: 'DRAFT',
      })
      .returning();

    if (!created) throw new DomainError('INTERNAL_ERROR', 'Failed to create split rule', 500);

    await this.auditService.log({
      actorUserId: userId,
      action: 'SPLIT_RULE_CREATED_DRAFT',
      resourceType: 'split_rule',
      resourceId: created.id,
      metadata: { destinationType: input.destinationType, destinationId: input.destinationId },
    });

    const activeBps = await this.getActivePercentageList(userId);
    const [kyc] = await this.db
      .select({ status: kycVerifications.status })
      .from(kycVerifications)
      .where(eq(kycVerifications.userId, userId))
      .limit(1);
    const canActivate = kyc?.status === 'APPROVED';

    return {
      rule: {
        id: created.id,
        ruleName: created.ruleName,
        destinationType: created.destinationType,
        destinationId: created.destinationId,
        destinationName: dest.name,
        currency: created.currency,
        allocationMethod: created.allocationMethod,
        allocationValue: created.allocationValue.toString(),
        priority: created.priority,
        status: created.status,
      },
      estimatedFeeBreakdown:
        created.allocationMethod === 'FIXED'
          ? this.estimateFee(created.destinationType, created.allocationValue)
          : null,
      operationalEligibility: {
        canActivate,
        blockingReason: canActivate ? null : 'Complete KYC verification before activating split rules.',
      },
      activePercentageTotalBps: activeBps.reduce((a, b) => a + b, 0n).toString(),
    };
  }

  public async getRuleDetail(userId: string, ruleId: string) {
    const [r] = await this.db
      .select()
      .from(splitRules)
      .where(and(eq(splitRules.id, ruleId), eq(splitRules.userId, userId), isNull(splitRules.deletedAt)))
      .limit(1);
    if (!r) throw new DomainError('NOT_FOUND', 'Split rule not found', 404);

    const history = await this.db
      .select()
      .from(splitExecutionItems)
      .where(eq(splitExecutionItems.splitRuleId, r.id))
      .orderBy(desc(splitExecutionItems.createdAt))
      .limit(20);

    return {
      rule: {
        id: r.id,
        ruleName: r.ruleName,
        destinationType: r.destinationType,
        destinationId: r.destinationId,
        currency: r.currency,
        allocationMethod: r.allocationMethod,
        allocationValue: r.allocationValue.toString(),
        priority: r.priority,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      },
      executionHistory: history.map((h) => ({
        id: h.id,
        splitExecutionId: h.splitExecutionId,
        requestedPrincipalMinor: h.requestedPrincipalMinor.toString(),
        actualPrincipalMinor: h.actualPrincipalMinor.toString(),
        providerFeeMinor: h.providerFeeMinor.toString(),
        status: h.status,
        skipReason: h.skipReason,
        createdAt: h.createdAt.toISOString(),
      })),
    };
  }

  public async updateRule(
    userId: string,
    ruleId: string,
    input: {
      ruleName?: string;
      allocationMethod?: AllocationMethod;
      allocationValue?: bigint;
      priority?: number;
    },
  ) {
    const [existing] = await this.db
      .select()
      .from(splitRules)
      .where(and(eq(splitRules.id, ruleId), eq(splitRules.userId, userId), isNull(splitRules.deletedAt)))
      .limit(1);
    if (!existing) throw new DomainError('NOT_FOUND', 'Split rule not found', 404);

    const nextMethod = input.allocationMethod ?? existing.allocationMethod;
    const nextValue = input.allocationValue ?? existing.allocationValue;
    const nextPriority = input.priority ?? existing.priority;

    if (nextValue <= 0n) throw new DomainError('VALIDATION_ERROR', 'Allocation value must be positive', 400);
    if (nextMethod === 'PERCENTAGE' && nextValue > 10_000n) {
      throw new DomainError('VALIDATION_ERROR', 'Percentage cannot exceed 100%', 400);
    }
    if (nextPriority < 1 || nextPriority > 10) {
      throw new DomainError('VALIDATION_ERROR', 'Priority must be between 1 and 10', 400);
    }

    if (existing.status === 'ACTIVE' && nextMethod === 'PERCENTAGE') {
      const otherActive = await this.getActivePercentageList(userId, existing.id);
      validateActivePercentageTotal([...otherActive, nextValue]);
    }

    await this.db
      .update(splitRules)
      .set({
        ...(input.ruleName !== undefined ? { ruleName: input.ruleName.trim() } : {}),
        allocationMethod: nextMethod,
        allocationValue: nextValue,
        priority: nextPriority,
        updatedAt: new Date(),
      })
      .where(eq(splitRules.id, existing.id));

    await this.auditService.log({
      actorUserId: userId,
      action: 'SPLIT_RULE_UPDATED',
      resourceType: 'split_rule',
      resourceId: existing.id,
    });

    return this.getRuleDetail(userId, existing.id);
  }

  public async setRuleStatus(
    userId: string,
    ruleId: string,
    nextStatus: 'ACTIVE' | 'PAUSED',
  ) {
    const [existing] = await this.db
      .select()
      .from(splitRules)
      .where(and(eq(splitRules.id, ruleId), eq(splitRules.userId, userId), isNull(splitRules.deletedAt)))
      .limit(1);
    if (!existing) throw new DomainError('NOT_FOUND', 'Split rule not found', 404);

    if (nextStatus === 'ACTIVE' && existing.allocationMethod === 'PERCENTAGE') {
      const otherActive = await this.getActivePercentageList(userId, existing.id);
      validateActivePercentageTotal([...otherActive, existing.allocationValue]);
    }

    await this.db
      .update(splitRules)
      .set({ status: nextStatus, updatedAt: new Date() })
      .where(eq(splitRules.id, existing.id));

    await this.auditService.log({
      actorUserId: userId,
      action: nextStatus === 'ACTIVE' ? 'SPLIT_RULE_ACTIVATED' : 'SPLIT_RULE_PAUSED',
      resourceType: 'split_rule',
      resourceId: existing.id,
    });

    return this.getRuleDetail(userId, existing.id);
  }

  public async deleteRule(userId: string, ruleId: string): Promise<{ deleted: true }> {
    const now = new Date();
    const updated = await this.db
      .update(splitRules)
      .set({ status: 'ARCHIVED', deletedAt: now, updatedAt: now })
      .where(and(eq(splitRules.id, ruleId), eq(splitRules.userId, userId), isNull(splitRules.deletedAt)))
      .returning({ id: splitRules.id });

    if (updated.length === 0) throw new DomainError('NOT_FOUND', 'Split rule not found', 404);

    await this.auditService.log({
      actorUserId: userId,
      action: 'SPLIT_RULE_DELETED',
      resourceType: 'split_rule',
      resourceId: ruleId,
    });
    return { deleted: true };
  }

  private async resolveOwnedDestination(
    userId: string,
    type: DestinationType,
    id: string,
  ): Promise<{ name: string; currency: string }> {
    if (type === 'WALLET') {
      const [w] = await this.db
        .select()
        .from(wallets)
        .where(and(eq(wallets.id, id), eq(wallets.userId, userId), isNull(wallets.deletedAt)))
        .limit(1);
      if (!w) throw new DomainError('NOT_FOUND', 'Target wallet not found', 404);
      return { name: w.name, currency: w.currency };
    }
    const [b] = await this.db
      .select()
      .from(beneficiaries)
      .where(
        and(eq(beneficiaries.id, id), eq(beneficiaries.userId, userId), isNull(beneficiaries.deletedAt)),
      )
      .limit(1);
    if (!b) throw new DomainError('NOT_FOUND', 'Target beneficiary not found', 404);
    return { name: b.name, currency: b.currency };
  }

  private async getActivePercentageList(userId: string, excludeRuleId?: string): Promise<bigint[]> {
    const rows = await this.db
      .select({ id: splitRules.id, allocationValue: splitRules.allocationValue })
      .from(splitRules)
      .where(
        and(
          eq(splitRules.userId, userId),
          eq(splitRules.status, 'ACTIVE'),
          eq(splitRules.allocationMethod, 'PERCENTAGE'),
          isNull(splitRules.deletedAt),
        ),
      );
    return rows.filter((r) => r.id !== excludeRuleId).map((r) => r.allocationValue);
  }

  private computeOperationalStatus(
    ruleStatus: string,
    kycApproved: boolean,
    dvaProvisioned: boolean,
  ): RuleOperationalStatus {
    if (ruleStatus === 'DRAFT') return 'DRAFT_NOT_ACTIVATED';
    if (ruleStatus === 'PAUSED') return 'PAUSED_BY_USER';
    if (!kycApproved) return 'BLOCKED_KYC_REQUIRED';
    if (!dvaProvisioned) return 'BLOCKED_SALARY_ACCOUNT_NOT_PROVISIONED';
    return 'OPERATIONAL';
  }

  private estimateFee(destType: DestinationType, principalMinor: bigint) {
    const q =
      destType === 'WALLET'
        ? this.feeCalculator.quoteWalletAllocation(principalMinor)
        : this.feeCalculator.quoteBeneficiaryPayout(principalMinor);
    return {
      principalMinor: q.principalMinor.toString(),
      providerFeeMinor: q.providerFeeMinor.toString(),
      platformFeeMinor: q.platformFeeMinor.toString(),
      totalFeeMinor: q.totalFeeMinor.toString(),
      grossDebitMinor: q.grossDebitMinor.toString(),
      netCreditMinor: q.netCreditMinor.toString(),
    };
  }
}
