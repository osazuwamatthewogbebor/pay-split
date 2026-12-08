import { and, eq, sql } from 'drizzle-orm';
import type { AppDatabase, DbTx } from '../adapters/db/index.js';
import { ledgerAccounts, ledgerEntries, ledgerJournals } from '../adapters/db/schema/index.js';
import { DomainError } from '../domain/errors.js';
import {
  assertBalancedJournalEntries,
  assertNonNegativeAfterDebit,
  computeAccountBalance,
  type JournalLineInput,
} from '../domain/ledger-rules.js';

export type SystemAccountType =
  | 'SYSTEM_PAYSTACK_SETTLEMENT'
  | 'SYSTEM_OUTBOUND_CLEARING'
  | 'SYSTEM_PLATFORM_REVENUE'
  | 'SYSTEM_PROVIDER_FEE_EXPENSE';

export type LedgerJournalType =
  | 'SALARY_RECEIPT'
  | 'WALLET_ALLOCATION'
  | 'WALLET_TO_SALARY'
  | 'PAYOUT_HOLD'
  | 'PAYOUT_SETTLE'
  | 'PAYOUT_REVERSAL'
  | 'FEE_SETTLE';

export interface SystemAccountIds {
  settlementId: string;
  outboundClearingId: string;
  platformRevenueId: string;
  providerFeeExpenseId: string;
}

export class LedgerService {
  constructor(private readonly db: AppDatabase) {}

  public async ensureSystemAccountsInTx(tx: DbTx, currency: string): Promise<SystemAccountIds> {
    const specs: Array<{ type: SystemAccountType; normal: 'DEBIT' | 'CREDIT' }> = [
      { type: 'SYSTEM_PAYSTACK_SETTLEMENT', normal: 'DEBIT' },
      { type: 'SYSTEM_OUTBOUND_CLEARING', normal: 'CREDIT' },
      { type: 'SYSTEM_PLATFORM_REVENUE', normal: 'CREDIT' },
      { type: 'SYSTEM_PROVIDER_FEE_EXPENSE', normal: 'DEBIT' },
    ];

    for (const spec of specs) {
      await tx
        .insert(ledgerAccounts)
        .values({
          ownerType: 'SYSTEM',
          userId: null,
          accountType: spec.type,
          currency,
          normalBalance: spec.normal,
        })
        .onConflictDoNothing();
    }

    const rows = await tx
      .select()
      .from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.ownerType, 'SYSTEM'), eq(ledgerAccounts.currency, currency)));

    const byType = new Map(rows.map((r) => [r.accountType, r.id]));
    const settlementId = byType.get('SYSTEM_PAYSTACK_SETTLEMENT');
    const outboundClearingId = byType.get('SYSTEM_OUTBOUND_CLEARING');
    const platformRevenueId = byType.get('SYSTEM_PLATFORM_REVENUE');
    const providerFeeExpenseId = byType.get('SYSTEM_PROVIDER_FEE_EXPENSE');

    if (!settlementId || !outboundClearingId || !platformRevenueId || !providerFeeExpenseId) {
      throw new DomainError('INTERNAL_ERROR', 'Failed to initialize system ledger accounts', 500);
    }

    return { settlementId, outboundClearingId, platformRevenueId, providerFeeExpenseId };
  }

  public async getOrCreateUserSalaryAccountInTx(
    tx: DbTx,
    userId: string,
    currency: string,
  ): Promise<string> {
    await tx
      .insert(ledgerAccounts)
      .values({
        ownerType: 'USER',
        userId,
        accountType: 'USER_SALARY_ACCOUNT',
        currency,
        normalBalance: 'CREDIT',
      })
      .onConflictDoNothing();

    const [row] = await tx
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .where(
        and(
          eq(ledgerAccounts.userId, userId),
          eq(ledgerAccounts.accountType, 'USER_SALARY_ACCOUNT'),
          eq(ledgerAccounts.currency, currency),
        ),
      )
      .limit(1);

    if (!row) {
      throw new DomainError('INTERNAL_ERROR', 'Failed to resolve user salary ledger account', 500);
    }
    return row.id;
  }

  public async createWalletLedgerAccountInTx(
    tx: DbTx,
    userId: string,
    currency: string,
  ): Promise<string> {
    const [row] = await tx
      .insert(ledgerAccounts)
      .values({
        ownerType: 'USER',
        userId,
        accountType: 'USER_WALLET',
        currency,
        normalBalance: 'CREDIT',
      })
      .returning({ id: ledgerAccounts.id });
    if (!row) {
      throw new DomainError('INTERNAL_ERROR', 'Failed to create wallet ledger account', 500);
    }
    return row.id;
  }

  public async lockAccountInTx(tx: DbTx, ledgerAccountId: string): Promise<{
    id: string;
    normalBalance: 'DEBIT' | 'CREDIT';
    accountType: string;
  }> {
    const [acc] = await tx
      .select({
        id: ledgerAccounts.id,
        normalBalance: ledgerAccounts.normalBalance,
        accountType: ledgerAccounts.accountType,
      })
      .from(ledgerAccounts)
      .where(eq(ledgerAccounts.id, ledgerAccountId))
      .for('update');

    if (!acc) {
      throw new DomainError('NOT_FOUND', 'Ledger account not found', 404);
    }
    return acc;
  }

  public async getAccountBalanceInTx(tx: DbTx | AppDatabase, ledgerAccountId: string): Promise<bigint> {
    const [acc] = await tx
      .select({ normalBalance: ledgerAccounts.normalBalance })
      .from(ledgerAccounts)
      .where(eq(ledgerAccounts.id, ledgerAccountId))
      .limit(1);

    if (!acc) {
      throw new DomainError('NOT_FOUND', 'Ledger account not found', 404);
    }

    const [agg] = await tx
      .select({
        debits: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'DEBIT' THEN ${ledgerEntries.amountMinor} ELSE 0 END), 0)::text`,
        credits: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'CREDIT' THEN ${ledgerEntries.amountMinor} ELSE 0 END), 0)::text`,
      })
      .from(ledgerEntries)
      .where(eq(ledgerEntries.ledgerAccountId, ledgerAccountId));

    return computeAccountBalance(acc.normalBalance, {
      debitsMinor: BigInt(agg?.debits ?? '0'),
      creditsMinor: BigInt(agg?.credits ?? '0'),
    });
  }

  public async getWalletTotalsInTx(
    tx: DbTx | AppDatabase,
    ledgerAccountId: string,
  ): Promise<{
    availableBalanceMinor: bigint;
    totalAllocatedMinor: bigint;
    totalMovedToSalaryMinor: bigint;
  }> {
    const [agg] = await tx
      .select({
        credits: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'CREDIT' THEN ${ledgerEntries.amountMinor} ELSE 0 END), 0)::text`,
        debits: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'DEBIT' THEN ${ledgerEntries.amountMinor} ELSE 0 END), 0)::text`,
      })
      .from(ledgerEntries)
      .where(eq(ledgerEntries.ledgerAccountId, ledgerAccountId));

    const totalAllocatedMinor = BigInt(agg?.credits ?? '0');
    const totalMovedToSalaryMinor = BigInt(agg?.debits ?? '0');
    return {
      availableBalanceMinor: totalAllocatedMinor - totalMovedToSalaryMinor,
      totalAllocatedMinor,
      totalMovedToSalaryMinor,
    };
  }

  public async postJournalInTx(
    tx: DbTx,
    params: {
      reference: string;
      currency: string;
      journalType: LedgerJournalType;
      description: string;
      sourceTransactionId?: string;
      lines: readonly JournalLineInput[];
    },
  ): Promise<string> {
    assertBalancedJournalEntries(params.currency, params.lines);

    // Check non-negative invariant on any user salary/wallet account debited
    for (const line of params.lines) {
      if (line.direction === 'DEBIT') {
        const acc = await this.lockAccountInTx(tx, line.ledgerAccountId);
        if (acc.accountType === 'USER_SALARY_ACCOUNT' || acc.accountType === 'USER_WALLET') {
          const bal = await this.getAccountBalanceInTx(tx, line.ledgerAccountId);
          assertNonNegativeAfterDebit(bal, line.amountMinor);
        }
      }
    }

    const [journal] = await tx
      .insert(ledgerJournals)
      .values({
        reference: params.reference,
        currency: params.currency,
        journalType: params.journalType,
        description: params.description,
        sourceTransactionId: params.sourceTransactionId ?? null,
      })
      .returning({ id: ledgerJournals.id });

    if (!journal) {
      throw new DomainError('INTERNAL_ERROR', 'Failed to create ledger journal', 500);
    }

    await tx.insert(ledgerEntries).values(
      params.lines.map((line) => ({
        journalId: journal.id,
        ledgerAccountId: line.ledgerAccountId,
        currency: line.currency,
        direction: line.direction,
        amountMinor: line.amountMinor,
      })),
    );

    return journal.id;
  }

  public async verifyGlobalLedgerBalance(): Promise<{
    balanced: boolean;
    imbalances: Array<{ currency: string; debits: string; credits: string }>;
  }> {
    const rows = await this.db
      .select({
        currency: ledgerEntries.currency,
        debits: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'DEBIT' THEN ${ledgerEntries.amountMinor} ELSE 0 END), 0)::text`,
        credits: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'CREDIT' THEN ${ledgerEntries.amountMinor} ELSE 0 END), 0)::text`,
      })
      .from(ledgerEntries)
      .groupBy(ledgerEntries.currency);

    const imbalances = rows.filter((r) => r.debits !== r.credits);
    return { balanced: imbalances.length === 0, imbalances };
  }
}
