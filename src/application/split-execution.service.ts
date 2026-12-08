import crypto from 'node:crypto';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type pino from 'pino';
import type { AppDatabase, DbTx } from '../adapters/db/index.js';
import {
  adminPayInRuns,
  beneficiaries,
  kycVerifications,
  salaryAccounts,
  salaryDeposits,
  splitExecutionItems,
  splitExecutions,
  splitRules,
  transactions,
  transferAttempts,
  users,
  wallets,
  webhookEvents,
} from '../adapters/db/schema/index.js';
import type { RegionPaymentRouter } from '../adapters/payments/router.js';
import type { InProcessMetrics } from '../config/metrics.js';
import { DomainError } from '../domain/errors.js';
import type { FeeCalculator } from '../domain/fees.js';
import { formatMinorCurrency } from '../domain/money.js';
import {
  evaluateSplitPlan,
  type SplitRuleInput,
} from '../domain/split-engine.js';
import type { AuditService } from './audit.service.js';
import type { LedgerService } from './ledger.service.js';
import type { NotificationService } from './notification.service.js';

interface PendingPayoutDispatch {
  transactionId: string;
  splitExecutionId: string;
  splitExecutionItemId: string;
  attemptId: string;
  reference: string;
  amountMinor: bigint;
  currency: string;
  recipientCode: string;
  destinationName: string;
  reason: string;
  countryCode: string;
  userId: string;
  userEmail: string;
  userFirstName: string;
}

export class SplitExecutionService {
  constructor(
    private readonly db: AppDatabase,
    private readonly paymentRouter: RegionPaymentRouter,
    private readonly ledgerService: LedgerService,
    private readonly feeCalculator: FeeCalculator,
    private readonly notificationService: NotificationService,
    private readonly auditService: AuditService,
    private readonly metrics: InProcessMetrics,
    private readonly logger: pino.Logger,
  ) {}

  public async handlePaymentWebhook(
    providerKey: string,
    rawBody: Buffer,
    signatureHeader: string | undefined,
    payload: unknown,
  ) {
    const adapter = this.paymentRouter.resolveByProvider(providerKey);
    if (!adapter || !adapter.verifyWebhookSignature(rawBody, signatureHeader)) {
      throw new DomainError('INVALID_WEBHOOK_SIGNATURE', 'Invalid payment webhook signature', 401);
    }

    const parsed = adapter.parseWebhook(payload);
    const inserted = await this.db
      .insert(webhookEvents)
      .values({
        provider: providerKey,
        eventKey: parsed.eventKey,
        eventType: parsed.kind,
        payload: (typeof payload === 'object' && payload !== null ? payload : {}) as Record<
          string,
          unknown
        >,
      })
      .onConflictDoNothing({ target: [webhookEvents.provider, webhookEvents.eventKey] })
      .returning({ id: webhookEvents.id });

    const firstInserted = inserted[0];
    if (!firstInserted) {
      return { duplicate: true, eventKey: parsed.eventKey };
    }
    const webhookId = firstInserted.id;

    try {
      if (parsed.kind === 'CHARGE_SUCCESS') {
        const result = await this.confirmPayInByReference(providerKey, parsed.reference);
        await this.markWebhook(webhookId, 'PROCESSED');
        return result;
      }

      if (parsed.kind === 'TRANSFER_UPDATE') {
        await this.applyTransferSettlement({
          providerReference: parsed.reference,
          status: parsed.status,
          feeMinor: parsed.feeMinor,
          failureReason: parsed.failureReason,
          rawPayload: (typeof payload === 'object' && payload !== null ? payload : {}) as Record<
            string,
            unknown
          >,
        });
        await this.markWebhook(webhookId, 'PROCESSED');
        return { processed: true, reference: parsed.reference };
      }

      if (parsed.kind === 'DVA_ASSIGN_UPDATE') {
        await this.db
          .update(salaryAccounts)
          .set({
            status: parsed.status,
            ...(parsed.accountNumber ? { accountNumber: parsed.accountNumber } : {}),
            ...(parsed.accountName ? { accountName: parsed.accountName } : {}),
            ...(parsed.bankName ? { bankName: parsed.bankName } : {}),
            ...(parsed.bankCode ? { bankCode: parsed.bankCode } : {}),
            updatedAt: new Date(),
          })
          .where(eq(salaryAccounts.providerCustomerCode, parsed.customerCode));
        await this.markWebhook(webhookId, 'PROCESSED');
        return { processed: true };
      }

      await this.markWebhook(webhookId, 'IGNORED');
      return { ignored: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.db
        .update(webhookEvents)
        .set({ status: 'FAILED', errorMessage: msg, processedAt: new Date() })
        .where(eq(webhookEvents.id, webhookId));
      throw err;
    }
  }

  public async confirmPayInByReference(providerKey: string, reference: string) {
    const adapter = this.paymentRouter.resolveByProvider(providerKey);
    if (!adapter) {
      throw new DomainError('PROVIDER_UNAVAILABLE', `Unknown payment provider: ${providerKey}`, 500);
    }

    const verified = await adapter.verifyTransaction(reference);
    if (verified.status !== 'success') {
      return { confirmed: false, status: verified.status, reference };
    }
    if (verified.amountMinor <= 0n) {
      throw new DomainError('VALIDATION_ERROR', 'Confirmed amount must be positive', 400);
    }

    // Check idempotency early
    const [existingDeposit] = await this.db
      .select()
      .from(salaryDeposits)
      .where(
        and(
          eq(salaryDeposits.provider, providerKey),
          eq(salaryDeposits.providerReference, reference),
        ),
      )
      .limit(1);

    if (existingDeposit) {
      const [exec] = await this.db
        .select()
        .from(splitExecutions)
        .where(
          and(
            eq(splitExecutions.salaryDepositId, existingDeposit.id),
            eq(splitExecutions.triggerType, 'AUTOMATIC'),
          ),
        )
        .limit(1);
      return {
        confirmed: true,
        duplicate: true,
        salaryDepositId: existingDeposit.id,
        splitExecutionId: exec?.id ?? null,
      };
    }

    const meta = verified.metadata;
    const metaSalaryAccountId =
      typeof meta['salaryAccountId'] === 'string' ? meta['salaryAccountId'] : undefined;
    const metaAdminRunId =
      typeof meta['adminPayInRunId'] === 'string' ? meta['adminPayInRunId'] : undefined;

    const salaryAcc = await this.findMatchingSalaryAccount({
      salaryAccountId: metaSalaryAccountId,
      accountNumber: verified.accountNumber,
      customerCode: verified.customerCode,
    });

    if (!salaryAcc) {
      throw new DomainError('NOT_FOUND', `No salary account matched deposit ${reference}`, 404);
    }
    if (verified.currency !== salaryAcc.currency) {
      throw new DomainError(
        'CROSS_CURRENCY_UNSUPPORTED',
        `Deposit currency ${verified.currency} mismatches salary account ${salaryAcc.currency}`,
        422,
      );
    }

    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, salaryAcc.userId))
      .limit(1);
    if (!user) throw new DomainError('NOT_FOUND', 'User not found', 404);

    const [kyc] = await this.db
      .select({ status: kycVerifications.status })
      .from(kycVerifications)
      .where(eq(kycVerifications.userId, user.id))
      .limit(1);

    const isAdminTest = meta['type'] === 'salary_payin' && Boolean(metaAdminRunId);
    const targetSalaryMinorMeta =
      typeof meta['targetSalaryMinor'] === 'string' ? BigInt(meta['targetSalaryMinor']) : null;
    const platformFeeMeta =
      typeof meta['platformFeeMinor'] === 'string' ? BigInt(meta['platformFeeMinor']) : 0n;

    const actualProviderFee = verified.feesMinor;
    const grossAmount = verified.amountMinor;
    const settledInPaystack = grossAmount - actualProviderFee;

    let netCreditedMinor: bigint;
    let platformFeeMinor: bigint;
    let absorbedProviderFee = 0n;

    if (verified.channel === 'dedicated_nuban') {
      const quote = this.feeCalculator.quoteInboundDva(grossAmount);
      platformFeeMinor = quote.platformFeeMinor;
      if (this.feeCalculator.getPolicy().passDvaFeeToUser) {
        netCreditedMinor = grossAmount - actualProviderFee - platformFeeMinor;
      } else {
        netCreditedMinor = grossAmount - platformFeeMinor;
        absorbedProviderFee = actualProviderFee;
      }
    } else if (targetSalaryMinorMeta !== null) {
      // Grossed-up checkout / admin pay-in
      netCreditedMinor = targetSalaryMinorMeta;
      platformFeeMinor = settledInPaystack - netCreditedMinor;
      if (platformFeeMinor < 0n) {
        // Fallback if actual Paystack fee exceeded estimate
        platformFeeMinor = platformFeeMeta;
        absorbedProviderFee = netCreditedMinor + platformFeeMinor - settledInPaystack;
      }
    } else {
      netCreditedMinor = settledInPaystack;
      platformFeeMinor = 0n;
    }

    const depositResult = await this.db.transaction(async (tx) => {
      const sys = await this.ledgerService.ensureSystemAccountsInTx(tx, salaryAcc.currency);
      const userSalaryLedgerId = await this.ledgerService.getOrCreateUserSalaryAccountInTx(
        tx,
        user.id,
        salaryAcc.currency,
      );
      await this.ledgerService.lockAccountInTx(tx, userSalaryLedgerId);

      const [again] = await tx
        .select({ id: salaryDeposits.id })
        .from(salaryDeposits)
        .where(
          and(
            eq(salaryDeposits.provider, providerKey),
            eq(salaryDeposits.providerReference, reference),
          ),
        )
        .limit(1);
      if (again) return { depositId: again.id, newlyCreated: false };

      const txRef = `SAL-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const [txRow] = await tx
        .insert(transactions)
        .values({
          userId: user.id,
          reference: txRef,
          providerReference: reference,
          currency: salaryAcc.currency,
          type: 'SALARY_RECEIPT',
          status: 'SUCCESS',
          sourceLedgerAccountId: sys.settlementId,
          destinationLedgerAccountId: userSalaryLedgerId,
          grossAmountMinor: grossAmount,
          principalMinor: netCreditedMinor,
          providerFeeMinor: actualProviderFee,
          platformFeeMinor,
          totalFeeMinor: actualProviderFee + platformFeeMinor,
          netAmountMinor: netCreditedMinor,
          description: isAdminTest
            ? 'Salary pay-in confirmed (Admin Sandbox Test)'
            : 'Incoming salary confirmed via dedicated collection account',
          settledAt: verified.paidAt ?? new Date(),
        })
        .returning();

      if (!txRow) throw new DomainError('INTERNAL_ERROR', 'Failed to insert salary transaction', 500);

      const journalLines = [
        {
          ledgerAccountId: sys.settlementId,
          currency: salaryAcc.currency,
          direction: 'DEBIT' as const,
          amountMinor: settledInPaystack,
        },
        ...(absorbedProviderFee > 0n
          ? [
              {
                ledgerAccountId: sys.providerFeeExpenseId,
                currency: salaryAcc.currency,
                direction: 'DEBIT' as const,
                amountMinor: absorbedProviderFee,
              },
            ]
          : []),
        {
          ledgerAccountId: userSalaryLedgerId,
          currency: salaryAcc.currency,
          direction: 'CREDIT' as const,
          amountMinor: netCreditedMinor,
        },
        ...(platformFeeMinor > 0n
          ? [
              {
                ledgerAccountId: sys.platformRevenueId,
                currency: salaryAcc.currency,
                direction: 'CREDIT' as const,
                amountMinor: platformFeeMinor,
              },
            ]
          : []),
      ];

      const journalId = await this.ledgerService.postJournalInTx(tx, {
        reference: `JRN-${txRef}`,
        currency: salaryAcc.currency,
        journalType: 'SALARY_RECEIPT',
        description: txRow.description,
        sourceTransactionId: txRow.id,
        lines: journalLines,
      });

      const [deposit] = await tx
        .insert(salaryDeposits)
        .values({
          userId: user.id,
          salaryAccountId: salaryAcc.id,
          currency: salaryAcc.currency,
          provider: providerKey,
          providerReference: reference,
          channel: verified.channel,
          grossAmountMinor: grossAmount,
          providerFeeMinor: actualProviderFee,
          platformFeeMinor,
          netCreditedMinor,
          unallocatedMinor: netCreditedMinor,
          status: 'CONFIRMED',
          isAdminTest,
          adminPayInRunId: metaAdminRunId ?? null,
          ledgerJournalId: journalId,
          confirmedAt: verified.paidAt ?? new Date(),
        })
        .returning({ id: salaryDeposits.id });

      if (!deposit) throw new DomainError('INTERNAL_ERROR', 'Failed to record salary deposit', 500);

      await this.notificationService.enqueueInSavepoint(tx, {
        userId: user.id,
        toEmail: user.email,
        firstName: user.firstName,
        eventType: 'SALARY_RECEIVED',
        dedupeKey: `salary:${deposit.id}`,
        title: `Salary received: ${formatMinorCurrency(netCreditedMinor, salaryAcc.currency)}`,
        body: `Confirmed salary deposit (${txRef}) credited to your Salary Account.`,
        templateData: {
          netCreditedFormatted: formatMinorCurrency(netCreditedMinor, salaryAcc.currency),
          grossFormatted: formatMinorCurrency(grossAmount, salaryAcc.currency),
          totalFeesFormatted: formatMinorCurrency(
            actualProviderFee + platformFeeMinor,
            salaryAcc.currency,
          ),
          reference: txRef,
        },
      });

      return { depositId: deposit.id, newlyCreated: true };
    });

    this.notificationService.wakeOutbox();

    let splitExecutionId: string | null = null;
    if (depositResult.newlyCreated && kyc?.status === 'APPROVED') {
      const splitRes = await this.executeSplitInternal({
        userId: user.id,
        triggerType: 'AUTOMATIC',
        salaryDepositId: depositResult.depositId,
      });
      splitExecutionId = splitRes.executionId;
    }

    if (metaAdminRunId) {
      await this.db
        .update(adminPayInRuns)
        .set({
          status: 'CONFIRMED',
          ...(splitExecutionId ? { splitExecutionId } : {}),
          updatedAt: new Date(),
        })
        .where(eq(adminPayInRuns.id, metaAdminRunId));
    }

    return {
      confirmed: true,
      salaryDepositId: depositResult.depositId,
      splitExecutionId,
    };
  }

  public async previewRunNow(userId: string) {
    const context = await this.loadRunNowContext(userId);
    const plan = evaluateSplitPlan({
      currency: context.currency,
      salaryBasisMinor: context.salaryBasisMinor,
      availableFundsMinor: context.availableFundsMinor,
      rules: context.rules,
      alreadyExecutedRuleIds: context.alreadyExecutedRuleIds,
      feeCalculator: this.feeCalculator,
    });

    return {
      currency: plan.currency,
      eligibleUnallocatedMinor: plan.availableBeforeMinor.toString(),
      salaryBasisMinor: plan.salaryBasisMinor.toString(),
      items: plan.items.map((i) => ({
        ruleId: i.ruleId,
        ruleName: i.ruleName,
        destinationType: i.destinationType,
        destinationId: i.destinationId,
        destinationName: i.destinationName,
        allocationMethod: i.allocationMethod,
        allocationValue: i.allocationValue.toString(),
        priority: i.priority,
        requestedPrincipalMinor: i.requestedPrincipalMinor.toString(),
        providerFeeMinor: i.providerFeeMinor.toString(),
        platformFeeMinor: i.platformFeeMinor.toString(),
        totalDebitMinor: i.totalDebitMinor.toString(),
        availableBeforeMinor: i.availableBeforeMinor.toString(),
        availableAfterMinor: i.availableAfterMinor.toString(),
        outcome: i.outcome,
        skipReason: i.skipReason ?? null,
      })),
      totals: {
        totalWalletAllocatedMinor: plan.totalWalletAllocatedMinor.toString(),
        totalBeneficiaryPrincipalMinor: plan.totalBeneficiaryPrincipalMinor.toString(),
        totalProviderFeeMinor: plan.totalProviderFeeMinor.toString(),
        totalPlatformFeeMinor: plan.totalPlatformFeeMinor.toString(),
        projectedRemainingSalaryMinor: plan.projectedRemainingMinor.toString(),
      },
    };
  }

  public async runNow(userId: string, idempotencyKey: string) {
    const context = await this.loadRunNowContext(userId);
    if (context.availableFundsMinor <= 0n) {
      throw new DomainError(
        'INSUFFICIENT_FUNDS',
        'No unallocated salary funds available to split',
        422,
      );
    }

    const res = await this.executeSplitInternal({
      userId,
      triggerType: 'MANUAL_RUN_NOW',
      salaryDepositId: context.latestDepositId ?? undefined,
      idempotencyKey,
    });

    return this.getExecutionDetail(userId, res.executionId);
  }

  private async executeSplitInternal(params: {
    userId: string;
    triggerType: 'AUTOMATIC' | 'MANUAL_RUN_NOW';
    salaryDepositId?: string;
    idempotencyKey?: string;
  }): Promise<{ executionId: string }> {
    const dispatches: PendingPayoutDispatch[] = [];

    const executionId = await this.db.transaction(async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.id, params.userId)).limit(1);
      if (!user || !user.countryCode) {
        throw new DomainError('NOT_FOUND', 'User not found', 404);
      }

      const sys = await this.ledgerService.ensureSystemAccountsInTx(tx, user.currency);
      const salaryLedgerId = await this.ledgerService.getOrCreateUserSalaryAccountInTx(
        tx,
        user.id,
        user.currency,
      );
      await this.ledgerService.lockAccountInTx(tx, salaryLedgerId);
      const availableFundsMinor = await this.ledgerService.getAccountBalanceInTx(tx, salaryLedgerId);

      let salaryBasisMinor = availableFundsMinor;
      const alreadyExecuted = new Set<string>();

      if (params.salaryDepositId) {
        const [dep] = await tx
          .select()
          .from(salaryDeposits)
          .where(eq(salaryDeposits.id, params.salaryDepositId))
          .limit(1);
        if (dep) {
          salaryBasisMinor = dep.netCreditedMinor;
          const priorItems = await tx
            .select({ splitRuleId: splitExecutionItems.splitRuleId })
            .from(splitExecutionItems)
            .where(
              and(
                eq(splitExecutionItems.salaryDepositId, dep.id),
                inArray(splitExecutionItems.status, ['SUCCESS', 'PENDING']),
              ),
            );
          for (const p of priorItems) {
            if (p.splitRuleId) alreadyExecuted.add(p.splitRuleId);
          }
        }
      }

      const activeRules = await tx
        .select()
        .from(splitRules)
        .where(
          and(
            eq(splitRules.userId, user.id),
            eq(splitRules.status, 'ACTIVE'),
            isNull(splitRules.deletedAt),
          ),
        );

      const userWallets = await tx
        .select()
        .from(wallets)
        .where(and(eq(wallets.userId, user.id), isNull(wallets.deletedAt)));
      const userBeneficiaries = await tx
        .select()
        .from(beneficiaries)
        .where(and(eq(beneficiaries.userId, user.id), isNull(beneficiaries.deletedAt)));

      const walletMap = new Map(userWallets.map((w) => [w.id, w]));
      const beneficiaryMap = new Map(userBeneficiaries.map((b) => [b.id, b]));

      const ruleInputs: SplitRuleInput[] = activeRules
        .map((r): SplitRuleInput | null => {
          const destName =
            r.destinationType === 'WALLET'
              ? walletMap.get(r.destinationId)?.name
              : beneficiaryMap.get(r.destinationId)?.name;
          if (!destName) return null;
          return {
            id: r.id,
            ruleName: r.ruleName,
            destinationType: r.destinationType,
            destinationId: r.destinationId,
            destinationName: destName,
            currency: r.currency,
            allocationMethod: r.allocationMethod,
            allocationValue: r.allocationValue,
            priority: r.priority,
            createdAt: r.createdAt,
          };
        })
        .filter((x): x is SplitRuleInput => x !== null);

      const plan =
        availableFundsMinor > 0n && salaryBasisMinor > 0n
          ? evaluateSplitPlan({
              currency: user.currency,
              salaryBasisMinor,
              availableFundsMinor,
              rules: ruleInputs,
              alreadyExecutedRuleIds: alreadyExecuted,
              feeCalculator: this.feeCalculator,
            })
          : {
              currency: user.currency,
              salaryBasisMinor,
              availableBeforeMinor: availableFundsMinor,
              projectedRemainingMinor: availableFundsMinor,
              totalWalletAllocatedMinor: 0n,
              totalBeneficiaryPrincipalMinor: 0n,
              totalProviderFeeMinor: 0n,
              totalPlatformFeeMinor: 0n,
              items: [],
            };

      const hasPendingBeneficiary = plan.items.some(
        (i) => i.outcome === 'EXECUTE' && i.destinationType === 'BENEFICIARY',
      );
      const hasSuccess = plan.items.some((i) => i.outcome === 'EXECUTE');
      const hasSkipped = plan.items.some((i) => i.outcome === 'SKIPPED_INSUFFICIENT_FUNDS');

      const initialStatus = hasPendingBeneficiary
        ? 'PENDING'
        : hasSuccess && hasSkipped
          ? 'PARTIALLY_COMPLETED'
          : hasSuccess
            ? 'SUCCESSFUL'
            : plan.items.length === 0
              ? 'SUCCESSFUL'
              : 'FAILED';

      const [exec] = await tx
        .insert(splitExecutions)
        .values({
          userId: user.id,
          currency: user.currency,
          triggerType: params.triggerType,
          salaryDepositId: params.salaryDepositId ?? null,
          salaryBasisMinor: plan.salaryBasisMinor,
          totalWalletAllocatedMinor: plan.totalWalletAllocatedMinor,
          totalBeneficiaryRequestedMinor: plan.totalBeneficiaryPrincipalMinor,
          totalProviderFeeMinor: plan.totalProviderFeeMinor,
          totalPlatformFeeMinor: plan.totalPlatformFeeMinor,
          remainingSalaryMinor: plan.projectedRemainingMinor,
          status: initialStatus,
          idempotencyKey: params.idempotencyKey ?? null,
          completedAt: initialStatus === 'PENDING' ? null : new Date(),
        })
        .returning();

      if (!exec) throw new DomainError('INTERNAL_ERROR', 'Failed to create split execution', 500);

      for (const item of plan.items) {
        if (item.outcome === 'SKIPPED_INSUFFICIENT_FUNDS') {
          await tx.insert(splitExecutionItems).values({
            splitExecutionId: exec.id,
            splitRuleId: item.ruleId,
            salaryDepositId: params.salaryDepositId ?? null,
            prioritySnapshot: item.priority,
            ruleNameSnapshot: item.ruleName,
            destinationType: item.destinationType,
            destinationId: item.destinationId,
            destinationNameSnapshot: item.destinationName,
            allocationMethodSnapshot: item.allocationMethod,
            allocationValueSnapshot: item.allocationValue,
            requestedPrincipalMinor: item.requestedPrincipalMinor,
            actualPrincipalMinor: 0n,
            providerFeeMinor: item.providerFeeMinor,
            platformFeeMinor: item.platformFeeMinor,
            availableBeforeMinor: item.availableBeforeMinor,
            status: 'SKIPPED_INSUFFICIENT_FUNDS',
            skipReason: item.skipReason ?? 'Insufficient funds',
          });

          await this.notificationService.enqueueInSavepoint(tx, {
            userId: user.id,
            toEmail: user.email,
            firstName: user.firstName,
            eventType: 'INSUFFICIENT_FUNDS_ALERT',
            dedupeKey: `skip:${exec.id}:${item.ruleId}`,
            title: `Rule skipped: ${item.ruleName}`,
            body: item.skipReason ?? 'Insufficient funds for rule execution',
            templateData: {
              ruleName: item.ruleName,
              requestedFormatted: formatMinorCurrency(item.requestedPrincipalMinor, user.currency),
              availableFormatted: formatMinorCurrency(item.availableBeforeMinor, user.currency),
            },
          });
          continue;
        }

        if (item.destinationType === 'WALLET') {
          const w = walletMap.get(item.destinationId);
          if (!w) throw new DomainError('NOT_FOUND', 'Wallet missing during split', 500);
          const txRef = `WLT-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

          const [txRow] = await tx
            .insert(transactions)
            .values({
              userId: user.id,
              reference: txRef,
              currency: user.currency,
              type: 'WALLET_ALLOCATION',
              status: 'SUCCESS',
              sourceLedgerAccountId: salaryLedgerId,
              destinationLedgerAccountId: w.ledgerAccountId,
              walletId: w.id,
              splitExecutionId: exec.id,
              splitRuleId: item.ruleId,
              grossAmountMinor: item.totalDebitMinor,
              principalMinor: item.requestedPrincipalMinor,
              providerFeeMinor: 0n,
              platformFeeMinor: 0n,
              totalFeeMinor: 0n,
              netAmountMinor: item.requestedPrincipalMinor,
              description: `Split allocation to ${w.name} wallet (${item.ruleName})`,
              settledAt: new Date(),
            })
            .returning();

          if (!txRow) throw new DomainError('INTERNAL_ERROR', 'Failed to insert wallet tx', 500);

          await this.ledgerService.postJournalInTx(tx, {
            reference: `JRN-${txRef}`,
            currency: user.currency,
            journalType: 'WALLET_ALLOCATION',
            description: txRow.description,
            sourceTransactionId: txRow.id,
            lines: [
              {
                ledgerAccountId: salaryLedgerId,
                currency: user.currency,
                direction: 'DEBIT',
                amountMinor: item.requestedPrincipalMinor,
              },
              {
                ledgerAccountId: w.ledgerAccountId,
                currency: user.currency,
                direction: 'CREDIT',
                amountMinor: item.requestedPrincipalMinor,
              },
            ],
          });

          await tx.insert(splitExecutionItems).values({
            splitExecutionId: exec.id,
            splitRuleId: item.ruleId,
            salaryDepositId: params.salaryDepositId ?? null,
            prioritySnapshot: item.priority,
            ruleNameSnapshot: item.ruleName,
            destinationType: item.destinationType,
            destinationId: item.destinationId,
            destinationNameSnapshot: item.destinationName,
            allocationMethodSnapshot: item.allocationMethod,
            allocationValueSnapshot: item.allocationValue,
            requestedPrincipalMinor: item.requestedPrincipalMinor,
            actualPrincipalMinor: item.requestedPrincipalMinor,
            providerFeeMinor: 0n,
            platformFeeMinor: 0n,
            availableBeforeMinor: item.availableBeforeMinor,
            status: 'SUCCESS',
            transactionId: txRow.id,
          });
        } else {
          // BENEFICIARY: Two-Phase Clearing Hold committed BEFORE external Paystack transfer call
          const b = beneficiaryMap.get(item.destinationId);
          if (!b) throw new DomainError('NOT_FOUND', 'Beneficiary missing during split', 500);
          const transferRef = `TRF-${exec.id.slice(0, 8)}-${item.ruleId.slice(0, 6)}-${crypto.randomBytes(3).toString('hex')}`;

          const [txRow] = await tx
            .insert(transactions)
            .values({
              userId: user.id,
              reference: transferRef,
              providerReference: transferRef,
              currency: user.currency,
              type: 'BENEFICIARY_TRANSFER',
              status: 'PENDING',
              sourceLedgerAccountId: salaryLedgerId,
              destinationLedgerAccountId: sys.outboundClearingId,
              beneficiaryId: b.id,
              splitExecutionId: exec.id,
              splitRuleId: item.ruleId,
              grossAmountMinor: item.totalDebitMinor,
              principalMinor: item.requestedPrincipalMinor,
              providerFeeMinor: item.providerFeeMinor,
              platformFeeMinor: item.platformFeeMinor,
              totalFeeMinor: item.providerFeeMinor + item.platformFeeMinor,
              netAmountMinor: item.requestedPrincipalMinor,
              description: `Salary split payout to ${b.name} (${b.bankName})`,
            })
            .returning();

          if (!txRow) throw new DomainError('INTERNAL_ERROR', 'Failed to insert payout tx', 500);

          await this.ledgerService.postJournalInTx(tx, {
            reference: `JRN-HOLD-${transferRef}`,
            currency: user.currency,
            journalType: 'PAYOUT_HOLD',
            description: `Reserve clearing hold for ${transferRef}`,
            sourceTransactionId: txRow.id,
            lines: [
              {
                ledgerAccountId: salaryLedgerId,
                currency: user.currency,
                direction: 'DEBIT',
                amountMinor: item.totalDebitMinor,
              },
              {
                ledgerAccountId: sys.outboundClearingId,
                currency: user.currency,
                direction: 'CREDIT',
                amountMinor: item.requestedPrincipalMinor + item.providerFeeMinor,
              },
              ...(item.platformFeeMinor > 0n
                ? [
                    {
                      ledgerAccountId: sys.platformRevenueId,
                      currency: user.currency,
                      direction: 'CREDIT' as const,
                      amountMinor: item.platformFeeMinor,
                    },
                  ]
                : []),
            ],
          });

          const [attempt] = await tx
            .insert(transferAttempts)
            .values({
              transactionId: txRow.id,
              attemptNumber: 1,
              providerReference: transferRef,
              status: 'INITIATED',
            })
            .returning();

          const [execItem] = await tx
            .insert(splitExecutionItems)
            .values({
              splitExecutionId: exec.id,
              splitRuleId: item.ruleId,
              salaryDepositId: params.salaryDepositId ?? null,
              prioritySnapshot: item.priority,
              ruleNameSnapshot: item.ruleName,
              destinationType: item.destinationType,
              destinationId: item.destinationId,
              destinationNameSnapshot: item.destinationName,
              allocationMethodSnapshot: item.allocationMethod,
              allocationValueSnapshot: item.allocationValue,
              requestedPrincipalMinor: item.requestedPrincipalMinor,
              actualPrincipalMinor: 0n,
              providerFeeMinor: item.providerFeeMinor,
              platformFeeMinor: item.platformFeeMinor,
              availableBeforeMinor: item.availableBeforeMinor,
              status: 'PENDING',
              transactionId: txRow.id,
            })
            .returning();

          if (!attempt || !execItem) {
            throw new DomainError('INTERNAL_ERROR', 'Failed to persist payout tracking records', 500);
          }

          dispatches.push({
            transactionId: txRow.id,
            splitExecutionId: exec.id,
            splitExecutionItemId: execItem.id,
            attemptId: attempt.id,
            reference: transferRef,
            amountMinor: item.requestedPrincipalMinor,
            currency: user.currency,
            recipientCode: b.providerRecipientCode,
            destinationName: b.name,
            reason: b.narration ?? `PaySplit payout (${item.ruleName})`,
            countryCode: user.countryCode,
            userId: user.id,
            userEmail: user.email,
            userFirstName: user.firstName,
          });
        }
      }

      if (params.salaryDepositId) {
        await tx
          .update(salaryDeposits)
          .set({ unallocatedMinor: plan.projectedRemainingMinor })
          .where(eq(salaryDeposits.id, params.salaryDepositId));
      }

      await this.auditService.logInTx(tx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: params.triggerType === 'AUTOMATIC' ? 'SPLIT_AUTOMATIC_RUN' : 'SPLIT_MANUAL_RUN_NOW',
        resourceType: 'split_execution',
        resourceId: exec.id,
      });

      if (initialStatus !== 'PENDING') {
        await this.notificationService.enqueueInSavepoint(tx, {
          userId: user.id,
          toEmail: user.email,
          firstName: user.firstName,
          eventType: 'SPLIT_EXECUTED_SUMMARY',
          dedupeKey: `split-summary:${exec.id}:${initialStatus}`,
          title: `Salary split ${initialStatus}`,
          body: 'Your salary split execution completed.',
          templateData: {
            status: initialStatus,
            walletAllocatedFormatted: formatMinorCurrency(plan.totalWalletAllocatedMinor, user.currency),
            beneficiaryFormatted: formatMinorCurrency(plan.totalBeneficiaryPrincipalMinor, user.currency),
            remainingFormatted: formatMinorCurrency(plan.projectedRemainingMinor, user.currency),
          },
        });
      }

      return exec.id;
    });

    this.metrics.recordSplitExecution();
    this.notificationService.wakeOutbox();

    // Execute external Paystack transfers OUTSIDE DB locks
    for (const d of dispatches) {
      await this.dispatchExternalTransfer(d);
    }

    return { executionId };
  }

  private async dispatchExternalTransfer(d: PendingPayoutDispatch): Promise<void> {
    const adapter = this.paymentRouter.resolveForCountry(d.countryCode);
    try {
      const res = await adapter.initiateTransfer({
        reference: d.reference,
        amountMinor: d.amountMinor,
        currency: d.currency,
        recipientCode: d.recipientCode,
        reason: d.reason,
      });

      if (res.status === 'uncertain') {
        await this.db.transaction(async (tx) => {
          await tx
            .update(transactions)
            .set({
              status: 'UNCERTAIN',
              nextStepHint: 'Provider request timed out; awaiting reconciliation check.',
              updatedAt: new Date(),
            })
            .where(eq(transactions.id, d.transactionId));
          await tx
            .update(transferAttempts)
            .set({
              status: 'UNCERTAIN',
              providerResponse: res.raw,
              failureReason: res.failureReason ?? 'Timeout',
              updatedAt: new Date(),
            })
            .where(eq(transferAttempts.id, d.attemptId));
        });
        return;
      }

      if (res.status === 'success' || res.status === 'failed') {
        await this.applyTransferSettlement({
          providerReference: d.reference,
          status: res.status,
          feeMinor: res.feeMinor,
          failureReason: res.failureReason,
          rawPayload: res.raw,
        });
        return;
      }

      await this.db
        .update(transferAttempts)
        .set({
          status: 'PENDING',
          providerTransferCode: res.transferCode,
          providerResponse: res.raw,
          updatedAt: new Date(),
        })
        .where(eq(transferAttempts.id, d.attemptId));
    } catch (err: unknown) {
      // Immediate 4xx rejection from Paystack (never debited at provider)
      const msg = err instanceof Error ? err.message : 'Transfer rejected by provider';
      this.logger.warn({ err, reference: d.reference }, 'Immediate Paystack transfer rejection');
      await this.applyTransferSettlement({
        providerReference: d.reference,
        status: 'failed',
        failureReason: msg,
        rawPayload: { error: msg },
      });
    }
  }

  public async applyTransferSettlement(params: {
    providerReference: string;
    status: 'success' | 'failed' | 'reversed';
    feeMinor?: bigint;
    failureReason?: string;
    rawPayload: Record<string, unknown>;
  }): Promise<void> {
    const settledExecutionId = await this.db.transaction(async (tx): Promise<string | null> => {
      const [txRow] = await tx
        .select()
        .from(transactions)
        .where(eq(transactions.providerReference, params.providerReference))
        .for('update')
        .limit(1);

      if (!txRow) return null;

      // Non-regression state machine
      if (txRow.status === 'REVERSED' || txRow.status === 'FAILED') return null;
      if (txRow.status === 'SUCCESS' && params.status !== 'reversed') return null;

      const [user] = await tx.select().from(users).where(eq(users.id, txRow.userId)).limit(1);
      const sys = await this.ledgerService.ensureSystemAccountsInTx(tx, txRow.currency);
      const salaryLedgerId = await this.ledgerService.getOrCreateUserSalaryAccountInTx(
        tx,
        txRow.userId,
        txRow.currency,
      );

      if (params.status === 'success') {
        const clearingRelease = txRow.principalMinor + txRow.providerFeeMinor;
        await this.ledgerService.postJournalInTx(tx, {
          reference: `JRN-SETTLE-${txRow.reference}`,
          currency: txRow.currency,
          journalType: 'PAYOUT_SETTLE',
          description: `Settled external transfer ${txRow.reference}`,
          sourceTransactionId: txRow.id,
          lines: [
            {
              ledgerAccountId: sys.outboundClearingId,
              currency: txRow.currency,
              direction: 'DEBIT',
              amountMinor: clearingRelease,
            },
            {
              ledgerAccountId: sys.settlementId,
              currency: txRow.currency,
              direction: 'CREDIT',
              amountMinor: clearingRelease,
            },
          ],
        });

        await tx
          .update(transactions)
          .set({ status: 'SUCCESS', settledAt: new Date(), updatedAt: new Date() })
          .where(eq(transactions.id, txRow.id));

        await tx
          .update(splitExecutionItems)
          .set({
            status: 'SUCCESS',
            actualPrincipalMinor: txRow.principalMinor,
            updatedAt: new Date(),
          })
          .where(eq(splitExecutionItems.transactionId, txRow.id));

        await tx
          .update(transferAttempts)
          .set({ status: 'SUCCESS', providerResponse: params.rawPayload, updatedAt: new Date() })
          .where(eq(transferAttempts.providerReference, params.providerReference));

        if (user) {
          await this.notificationService.enqueueInSavepoint(tx, {
            userId: user.id,
            toEmail: user.email,
            firstName: user.firstName,
            eventType: 'DISBURSEMENT_RECEIPT',
            dedupeKey: `receipt:${txRow.id}`,
            title: `Disbursement Receipt: ${formatMinorCurrency(txRow.principalMinor, txRow.currency)}`,
            body: txRow.description,
            templateData: {
              destinationName: txRow.description,
              amountFormatted: formatMinorCurrency(txRow.principalMinor, txRow.currency),
              feeFormatted: formatMinorCurrency(txRow.totalFeeMinor, txRow.currency),
              reference: txRow.reference,
            },
          });
        }
      } else {
        // failed (from PENDING/UNCERTAIN) or reversed (from SUCCESS)
        const isFromSettled = txRow.status === 'SUCCESS';
        const refundPrincipalAndProviderFee = txRow.principalMinor + txRow.providerFeeMinor;

        await this.ledgerService.postJournalInTx(tx, {
          reference: `JRN-REV-${txRow.reference}-${Date.now().toString(36)}`,
          currency: txRow.currency,
          journalType: 'PAYOUT_REVERSAL',
          description: `Reversal for ${txRow.reference}: ${params.failureReason ?? params.status}`,
          sourceTransactionId: txRow.id,
          lines: [
            {
              ledgerAccountId: isFromSettled ? sys.settlementId : sys.outboundClearingId,
              currency: txRow.currency,
              direction: 'DEBIT',
              amountMinor: refundPrincipalAndProviderFee,
            },
            ...(txRow.platformFeeMinor > 0n
              ? [
                  {
                    ledgerAccountId: sys.platformRevenueId,
                    currency: txRow.currency,
                    direction: 'DEBIT' as const,
                    amountMinor: txRow.platformFeeMinor,
                  },
                ]
              : []),
            {
              ledgerAccountId: salaryLedgerId,
              currency: txRow.currency,
              direction: 'CREDIT',
              amountMinor: txRow.grossAmountMinor,
            },
          ],
        });

        const nextTxStatus = params.status === 'reversed' ? 'REVERSED' : 'FAILED';
        const nextItemStatus = params.status === 'reversed' ? 'REVERSED' : 'FAILED';

        await tx
          .update(transactions)
          .set({
            status: nextTxStatus,
            failureReason: params.failureReason ?? `Transfer ${params.status}`,
            nextStepHint: 'Funds were returned to your Salary Account. You may retry via Run Now.',
            updatedAt: new Date(),
          })
          .where(eq(transactions.id, txRow.id));

        await tx
          .update(splitExecutionItems)
          .set({
            status: nextItemStatus,
            actualPrincipalMinor: 0n,
            skipReason: params.failureReason ?? `Transfer ${params.status}`,
            updatedAt: new Date(),
          })
          .where(eq(splitExecutionItems.transactionId, txRow.id));

        await tx
          .update(transferAttempts)
          .set({
            status: params.status === 'reversed' ? 'REVERSED' : 'FAILED',
            failureReason: params.failureReason ?? params.status,
            providerResponse: params.rawPayload,
            updatedAt: new Date(),
          })
          .where(eq(transferAttempts.providerReference, params.providerReference));

        this.metrics.recordTransferFailure();

        if (user) {
          await this.notificationService.enqueueInSavepoint(tx, {
            userId: user.id,
            toEmail: user.email,
            firstName: user.firstName,
            eventType: 'TRANSFER_FAILED_ALERT',
            dedupeKey: `failed:${txRow.id}:${nextTxStatus}`,
            title: 'Transfer failed — funds returned',
            body: `Transfer ${txRow.reference} ${nextTxStatus.toLowerCase()}. Funds returned to Salary Account.`,
            templateData: {
              destinationName: txRow.description,
              amountFormatted: formatMinorCurrency(txRow.principalMinor, txRow.currency),
              reason: params.failureReason ?? `Transfer ${params.status}`,
            },
          });
        }
      }

      if (txRow.splitExecutionId) {
        await this.recalculateSplitExecutionStatusInTx(tx, txRow.splitExecutionId);
        return txRow.splitExecutionId;
      }
      return null;
    });

    if (settledExecutionId !== null) {
      this.notificationService.wakeOutbox();
    }
  }

  private async recalculateSplitExecutionStatusInTx(tx: DbTx, executionId: string): Promise<void> {
    const items = await tx
      .select()
      .from(splitExecutionItems)
      .where(eq(splitExecutionItems.splitExecutionId, executionId));

    const hasPending = items.some((i) => i.status === 'PENDING');
    if (hasPending) return;

    const successCount = items.filter((i) => i.status === 'SUCCESS').length;
    const nonSuccessCount = items.filter((i) => i.status !== 'SUCCESS').length;

    const finalStatus =
      nonSuccessCount === 0
        ? 'SUCCESSFUL'
        : successCount > 0
          ? 'PARTIALLY_COMPLETED'
          : 'FAILED';

    await tx
      .update(splitExecutions)
      .set({ status: finalStatus, completedAt: new Date() })
      .where(eq(splitExecutions.id, executionId));
  }

  public async reconcileExecution(userId: string, executionId: string) {
    const [exec] = await this.db
      .select()
      .from(splitExecutions)
      .where(and(eq(splitExecutions.id, executionId), eq(splitExecutions.userId, userId)))
      .limit(1);
    if (!exec) throw new DomainError('NOT_FOUND', 'Split execution not found', 404);

    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    const adapter = this.paymentRouter.resolveForCountry(user?.countryCode ?? 'NG');

    const pendingTxns = await this.db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.splitExecutionId, executionId),
          inArray(transactions.status, ['PENDING', 'UNCERTAIN']),
        ),
      );

    for (const t of pendingTxns) {
      if (!t.providerReference) continue;
      const verified = await adapter.verifyTransfer(t.providerReference);
      if (verified.status === 'success' || verified.status === 'failed' || verified.status === 'reversed') {
        await this.applyTransferSettlement({
          providerReference: t.providerReference,
          status: verified.status,
          feeMinor: verified.feeMinor,
          failureReason: verified.failureReason,
          rawPayload: verified.raw,
        });
      }
    }

    return this.getExecutionDetail(userId, executionId);
  }

  public async listExecutions(userId: string, params: { page: number; limit: number }) {
    const offset = (params.page - 1) * params.limit;
    const rows = await this.db
      .select()
      .from(splitExecutions)
      .where(eq(splitExecutions.userId, userId))
      .orderBy(desc(splitExecutions.createdAt))
      .limit(params.limit)
      .offset(offset);

    return {
      items: rows.map((e) => ({
        id: e.id,
        triggerType: e.triggerType,
        currency: e.currency,
        salaryBasisMinor: e.salaryBasisMinor.toString(),
        totalWalletAllocatedMinor: e.totalWalletAllocatedMinor.toString(),
        totalBeneficiaryRequestedMinor: e.totalBeneficiaryRequestedMinor.toString(),
        totalProviderFeeMinor: e.totalProviderFeeMinor.toString(),
        totalPlatformFeeMinor: e.totalPlatformFeeMinor.toString(),
        remainingSalaryMinor: e.remainingSalaryMinor.toString(),
        status: e.status,
        createdAt: e.createdAt.toISOString(),
        completedAt: e.completedAt?.toISOString() ?? null,
      })),
      page: params.page,
      limit: params.limit,
    };
  }

  public async getExecutionDetail(userId: string, executionId: string) {
    const [exec] = await this.db
      .select()
      .from(splitExecutions)
      .where(and(eq(splitExecutions.id, executionId), eq(splitExecutions.userId, userId)))
      .limit(1);
    if (!exec) throw new DomainError('NOT_FOUND', 'Split execution not found', 404);

    const items = await this.db
      .select()
      .from(splitExecutionItems)
      .where(eq(splitExecutionItems.splitExecutionId, exec.id))
      .orderBy(splitExecutionItems.prioritySnapshot);

    return {
      id: exec.id,
      triggerType: exec.triggerType,
      currency: exec.currency,
      salaryDepositId: exec.salaryDepositId,
      salaryBasisMinor: exec.salaryBasisMinor.toString(),
      totalWalletAllocatedMinor: exec.totalWalletAllocatedMinor.toString(),
      totalBeneficiaryRequestedMinor: exec.totalBeneficiaryRequestedMinor.toString(),
      totalProviderFeeMinor: exec.totalProviderFeeMinor.toString(),
      totalPlatformFeeMinor: exec.totalPlatformFeeMinor.toString(),
      remainingSalaryMinor: exec.remainingSalaryMinor.toString(),
      status: exec.status,
      createdAt: exec.createdAt.toISOString(),
      completedAt: exec.completedAt?.toISOString() ?? null,
      items: items.map((i) => ({
        id: i.id,
        splitRuleId: i.splitRuleId,
        ruleName: i.ruleNameSnapshot,
        destinationType: i.destinationType,
        destinationId: i.destinationId,
        destinationName: i.destinationNameSnapshot,
        allocationMethod: i.allocationMethodSnapshot,
        allocationValue: i.allocationValueSnapshot.toString(),
        priority: i.prioritySnapshot,
        requestedPrincipalMinor: i.requestedPrincipalMinor.toString(),
        actualPrincipalMinor: i.actualPrincipalMinor.toString(),
        providerFeeMinor: i.providerFeeMinor.toString(),
        platformFeeMinor: i.platformFeeMinor.toString(),
        availableBeforeMinor: i.availableBeforeMinor.toString(),
        status: i.status,
        skipReason: i.skipReason,
        transactionId: i.transactionId,
      })),
    };
  }

  private async loadRunNowContext(userId: string) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new DomainError('NOT_FOUND', 'User not found', 404);

    const salaryLedgerId = await this.db.transaction((tx) =>
      this.ledgerService.getOrCreateUserSalaryAccountInTx(tx, userId, user.currency),
    );
    const availableFundsMinor = await this.ledgerService.getAccountBalanceInTx(this.db, salaryLedgerId);

    const [latestDeposit] = await this.db
      .select()
      .from(salaryDeposits)
      .where(eq(salaryDeposits.userId, userId))
      .orderBy(desc(salaryDeposits.confirmedAt))
      .limit(1);

    const alreadyExecutedRuleIds = new Set<string>();
    if (latestDeposit) {
      const prior = await this.db
        .select({ splitRuleId: splitExecutionItems.splitRuleId })
        .from(splitExecutionItems)
        .where(
          and(
            eq(splitExecutionItems.salaryDepositId, latestDeposit.id),
            inArray(splitExecutionItems.status, ['SUCCESS', 'PENDING']),
          ),
        );
      for (const p of prior) {
        if (p.splitRuleId) alreadyExecutedRuleIds.add(p.splitRuleId);
      }
    }

    const [activeRules, userWallets, userBeneficiaries] = await Promise.all([
      this.db
        .select()
        .from(splitRules)
        .where(
          and(
            eq(splitRules.userId, userId),
            eq(splitRules.status, 'ACTIVE'),
            isNull(splitRules.deletedAt),
          ),
        ),
      this.db
        .select()
        .from(wallets)
        .where(and(eq(wallets.userId, userId), isNull(wallets.deletedAt))),
      this.db
        .select()
        .from(beneficiaries)
        .where(and(eq(beneficiaries.userId, userId), isNull(beneficiaries.deletedAt))),
    ]);

    const walletMap = new Map(userWallets.map((w) => [w.id, w]));
    const beneficiaryMap = new Map(userBeneficiaries.map((b) => [b.id, b]));
    const rules: SplitRuleInput[] = activeRules
      .map((r): SplitRuleInput | null => {
        const destName =
          r.destinationType === 'WALLET'
            ? walletMap.get(r.destinationId)?.name
            : beneficiaryMap.get(r.destinationId)?.name;
        if (!destName) return null;
        return {
          id: r.id,
          ruleName: r.ruleName,
          destinationType: r.destinationType,
          destinationId: r.destinationId,
          destinationName: destName,
          currency: r.currency,
          allocationMethod: r.allocationMethod,
          allocationValue: r.allocationValue,
          priority: r.priority,
          createdAt: r.createdAt,
        };
      })
      .filter((x): x is SplitRuleInput => x !== null);

    return {
      currency: user.currency,
      salaryBasisMinor: latestDeposit?.netCreditedMinor ?? availableFundsMinor,
      availableFundsMinor,
      latestDepositId: latestDeposit?.id ?? null,
      alreadyExecutedRuleIds,
      rules,
    };
  }

  private async findMatchingSalaryAccount(params: {
    salaryAccountId?: string;
    accountNumber?: string;
    customerCode?: string;
  }) {
    if (params.salaryAccountId) {
      const [byId] = await this.db
        .select()
        .from(salaryAccounts)
        .where(eq(salaryAccounts.id, params.salaryAccountId))
        .limit(1);
      if (byId) return byId;
    }
    if (params.accountNumber) {
      const [byAcct] = await this.db
        .select()
        .from(salaryAccounts)
        .where(eq(salaryAccounts.accountNumber, params.accountNumber))
        .limit(1);
      if (byAcct) return byAcct;
    }
    if (params.customerCode) {
      const [byCust] = await this.db
        .select()
        .from(salaryAccounts)
        .where(eq(salaryAccounts.providerCustomerCode, params.customerCode))
        .limit(1);
      if (byCust) return byCust;
    }
    return null;
  }

  private async markWebhook(webhookId: string, status: 'PROCESSED' | 'IGNORED'): Promise<void> {
    await this.db
      .update(webhookEvents)
      .set({ status, processedAt: new Date() })
      .where(eq(webhookEvents.id, webhookId));
  }
}
