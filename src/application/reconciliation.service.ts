import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import type { AppDatabase } from '../adapters/db/index.js';
import {
  reconciliationMismatches,
  reconciliationRuns,
  salaryDeposits,
  transactions,
} from '../adapters/db/schema/index.js';
import type { RegionPaymentRouter } from '../adapters/payments/router.js';
import { DomainError } from '../domain/errors.js';
import type { AuditService } from './audit.service.js';
import type { LedgerService } from './ledger.service.js';
import type { SplitExecutionService } from './split-execution.service.js';

export class ReconciliationService {
  constructor(
    private readonly db: AppDatabase,
    private readonly paymentRouter: RegionPaymentRouter,
    private readonly ledgerService: LedgerService,
    private readonly splitExecutionService: SplitExecutionService,
    private readonly auditService: AuditService,
  ) {}

  public async runReconciliation(params: {
    triggeredByUserId?: string;
    from: Date;
    to: Date;
    providerKey?: string;
  }) {
    const providerKey = params.providerKey ?? 'paystack';
    const adapter = this.paymentRouter.resolveByProvider(providerKey);
    if (!adapter) {
      throw new DomainError('PROVIDER_UNAVAILABLE', `Provider ${providerKey} not registered`, 500);
    }

    let autoHealedCount = 0;
    const detectedMismatches: Array<{
      mismatchType:
        | 'MISSING_LOCAL_RECORD'
        | 'MISSING_PROVIDER_RECORD'
        | 'AMOUNT_OR_FEE_MISMATCH'
        | 'LEDGER_IMBALANCE';
      providerReference: string | null;
      details: Record<string, unknown>;
    }> = [];

    // 1. Reconcile stale local PENDING/UNCERTAIN beneficiary transfers first
    const pendingTransfers = await this.db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.type, 'BENEFICIARY_TRANSFER'),
          inArray(transactions.status, ['PENDING', 'UNCERTAIN']),
        ),
      );

    for (const t of pendingTransfers) {
      if (!t.providerReference) continue;
      const verified = await adapter.verifyTransfer(t.providerReference);
      if (verified.status === 'success' || verified.status === 'failed' || verified.status === 'reversed') {
        await this.splitExecutionService.applyTransferSettlement({
          providerReference: t.providerReference,
          status: verified.status,
          feeMinor: verified.feeMinor,
          failureReason: verified.failureReason,
          rawPayload: verified.raw,
        });
        autoHealedCount += 1;
      }
    }

    // 2. Compare provider transactions & transfers in window against local records
    const [providerTxns, providerTransfers, localDeposits, localPayouts, ledgerCheck] =
      await Promise.all([
        adapter.listTransactions({ from: params.from, to: params.to }),
        adapter.listTransfers({ from: params.from, to: params.to }),
        this.db
          .select()
          .from(salaryDeposits)
          .where(
            and(
              gte(salaryDeposits.confirmedAt, params.from),
              lte(salaryDeposits.confirmedAt, params.to),
            ),
          ),
        this.db
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.type, 'BENEFICIARY_TRANSFER'),
              gte(transactions.createdAt, params.from),
              lte(transactions.createdAt, params.to),
            ),
          ),
        this.ledgerService.verifyGlobalLedgerBalance(),
      ]);

    const localDepositByRef = new Map(localDeposits.map((d) => [d.providerReference, d]));
    const localPayoutByRef = new Map(
      localPayouts.flatMap((p) => (p.providerReference ? [[p.providerReference, p] as const] : [])),
    );

    for (const pTx of providerTxns) {
      if (pTx.status !== 'success') continue;
      const local = localDepositByRef.get(pTx.providerReference);
      if (!local) {
        detectedMismatches.push({
          mismatchType: 'MISSING_LOCAL_RECORD',
          providerReference: pTx.providerReference,
          details: {
            kind: 'payin',
            amountMinor: pTx.amountMinor.toString(),
            currency: pTx.currency,
            channel: pTx.channel,
          },
        });
      } else if (local.grossAmountMinor !== pTx.amountMinor) {
        detectedMismatches.push({
          mismatchType: 'AMOUNT_OR_FEE_MISMATCH',
          providerReference: pTx.providerReference,
          details: {
            kind: 'payin',
            localGrossMinor: local.grossAmountMinor.toString(),
            providerAmountMinor: pTx.amountMinor.toString(),
          },
        });
      }
    }

    for (const pTrf of providerTransfers) {
      const local = localPayoutByRef.get(pTrf.providerReference);
      if (!local) {
        detectedMismatches.push({
          mismatchType: 'MISSING_LOCAL_RECORD',
          providerReference: pTrf.providerReference,
          details: { kind: 'transfer', status: pTrf.status },
        });
      }
    }

    if (!ledgerCheck.balanced) {
      detectedMismatches.push({
        mismatchType: 'LEDGER_IMBALANCE',
        providerReference: null,
        details: { imbalances: ledgerCheck.imbalances },
      });
    }

    const runId = await this.db.transaction(async (tx) => {
      const [run] = await tx
        .insert(reconciliationRuns)
        .values({
          triggeredByUserId: params.triggeredByUserId ?? null,
          fromDate: params.from,
          toDate: params.to,
          checkedTransactions: providerTxns.length,
          checkedTransfers: providerTransfers.length,
          autoHealedCount,
          mismatchCount: detectedMismatches.length,
        })
        .returning({ id: reconciliationRuns.id });

      if (!run) throw new DomainError('INTERNAL_ERROR', 'Failed to record reconciliation run', 500);

      if (detectedMismatches.length > 0) {
        await tx.insert(reconciliationMismatches).values(
          detectedMismatches.map((m) => ({
            runId: run.id,
            mismatchType: m.mismatchType,
            providerReference: m.providerReference,
            details: m.details,
          })),
        );
      }

      if (params.triggeredByUserId) {
        await this.auditService.logInTx(tx, {
          actorUserId: params.triggeredByUserId,
          action: 'ADMIN_RECONCILIATION_RUN',
          resourceType: 'reconciliation_run',
          resourceId: run.id,
          metadata: { autoHealedCount, mismatchCount: detectedMismatches.length },
        });
      }

      return run.id;
    });

    return {
      runId,
      checkedTransactions: providerTxns.length,
      checkedTransfers: providerTransfers.length,
      autoHealedCount,
      mismatchCount: detectedMismatches.length,
      mismatches: detectedMismatches,
    };
  }

  public async listRuns(limit = 20) {
    const runs = await this.db
      .select()
      .from(reconciliationRuns)
      .orderBy(desc(reconciliationRuns.createdAt))
      .limit(limit);

    const latestMismatches =
      runs[0] !== undefined
        ? await this.db
            .select()
            .from(reconciliationMismatches)
            .where(eq(reconciliationMismatches.runId, runs[0].id))
        : [];

    return {
      runs: runs.map((r) => ({
        ...r,
        fromDate: r.fromDate.toISOString(),
        toDate: r.toDate.toISOString(),
        createdAt: r.createdAt.toISOString(),
      })),
      latestMismatches,
    };
  }
}
