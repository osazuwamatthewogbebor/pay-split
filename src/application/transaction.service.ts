import { and, desc, eq, gte, ilike, lte, or, sql } from 'drizzle-orm';
import type { AppDatabase } from '../adapters/db/index.js';
import {
  beneficiaries,
  ledgerEntries,
  salaryAccounts,
  transactions,
  users,
  wallets,
} from '../adapters/db/schema/index.js';
import { DomainError } from '../domain/errors.js';
import { formatMinorCurrency } from '../domain/money.js';
import type { DocumentPort, StatementDocumentData } from '../ports/document.port.js';
import type { LedgerService } from './ledger.service.js';

export class TransactionService {
  constructor(
    private readonly db: AppDatabase,
    private readonly ledgerService: LedgerService,
    private readonly documentPort: DocumentPort,
  ) {}

  public async listTransactions(
    userId: string,
    params: {
      type?: string;
      status?: string;
      walletId?: string;
      beneficiaryId?: string;
      from?: Date;
      to?: Date;
      q?: string;
      page: number;
      limit: number;
    },
  ) {
    const conditions = [eq(transactions.userId, userId)];
    if (params.type) {
      conditions.push(
        eq(
          transactions.type,
          params.type.toUpperCase() as
            | 'SALARY_RECEIPT'
            | 'WALLET_ALLOCATION'
            | 'BENEFICIARY_TRANSFER'
            | 'WALLET_TO_SALARY'
            | 'REVERSAL',
        ),
      );
    }
    if (params.status) {
      conditions.push(
        eq(
          transactions.status,
          params.status.toUpperCase() as
            | 'PENDING'
            | 'UNCERTAIN'
            | 'RETRYING'
            | 'SUCCESS'
            | 'FAILED'
            | 'REVERSED',
        ),
      );
    }
    if (params.walletId) conditions.push(eq(transactions.walletId, params.walletId));
    if (params.beneficiaryId) conditions.push(eq(transactions.beneficiaryId, params.beneficiaryId));
    if (params.from) conditions.push(gte(transactions.createdAt, params.from));
    if (params.to) conditions.push(lte(transactions.createdAt, params.to));
    if (params.q && params.q.trim() !== '') {
      const pattern = `%${params.q.trim()}%`;
      const searchCond = or(
        ilike(transactions.reference, pattern),
        ilike(transactions.description, pattern),
      );
      if (searchCond) conditions.push(searchCond);
    }

    const offset = (params.page - 1) * params.limit;
    const [rows, countRow] = await Promise.all([
      this.db
        .select()
        .from(transactions)
        .where(and(...conditions))
        .orderBy(desc(transactions.createdAt))
        .limit(params.limit)
        .offset(offset),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(transactions)
        .where(and(...conditions)),
    ]);

    return {
      items: rows.map((t) => ({
        id: t.id,
        reference: t.reference,
        providerReference: t.providerReference,
        type: t.type,
        status: t.status,
        currency: t.currency,
        grossAmountMinor: t.grossAmountMinor.toString(),
        principalMinor: t.principalMinor.toString(),
        providerFeeMinor: t.providerFeeMinor.toString(),
        platformFeeMinor: t.platformFeeMinor.toString(),
        totalFeeMinor: t.totalFeeMinor.toString(),
        netAmountMinor: t.netAmountMinor.toString(),
        walletId: t.walletId,
        beneficiaryId: t.beneficiaryId,
        splitExecutionId: t.splitExecutionId,
        description: t.description,
        createdAt: t.createdAt.toISOString(),
        settledAt: t.settledAt?.toISOString() ?? null,
      })),
      total: countRow[0]?.count ?? 0,
      page: params.page,
      limit: params.limit,
    };
  }

  public async getTransactionDetail(userId: string, transactionId: string) {
    const [t] = await this.db
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, transactionId), eq(transactions.userId, userId)))
      .limit(1);
    if (!t) throw new DomainError('NOT_FOUND', 'Transaction not found', 404);

    const [walletRow, beneficiaryRow] = await Promise.all([
      t.walletId
        ? this.db.select().from(wallets).where(eq(wallets.id, t.walletId)).limit(1)
        : Promise.resolve([]),
      t.beneficiaryId
        ? this.db.select().from(beneficiaries).where(eq(beneficiaries.id, t.beneficiaryId)).limit(1)
        : Promise.resolve([]),
    ]);

    const sourceLabel =
      t.type === 'SALARY_RECEIPT'
        ? 'External Payroll / Collection Provider'
        : t.type === 'WALLET_TO_SALARY'
          ? `${walletRow[0]?.name ?? 'Wallet'} Wallet`
          : 'Dedicated Salary Account';

    const destinationLabel =
      t.type === 'SALARY_RECEIPT' || t.type === 'WALLET_TO_SALARY'
        ? 'Dedicated Salary Account'
        : t.type === 'WALLET_ALLOCATION'
          ? `${walletRow[0]?.name ?? 'Wallet'} Wallet`
          : `${beneficiaryRow[0]?.name ?? 'Beneficiary'} (${beneficiaryRow[0]?.bankName ?? 'Bank'} ${beneficiaryRow[0]?.accountNumberMasked ?? ''})`;

    return {
      id: t.id,
      reference: t.reference,
      providerReference: t.providerReference,
      type: t.type,
      status: t.status,
      currency: t.currency,
      sourceLabel,
      destinationLabel,
      splitExecutionId: t.splitExecutionId,
      splitRuleId: t.splitRuleId,
      paymentBreakdown: {
        currency: t.currency,
        grossAmountMinor: t.grossAmountMinor.toString(),
        principalMinor: t.principalMinor.toString(),
        providerFeeMinor: t.providerFeeMinor.toString(),
        platformFeeMinor: t.platformFeeMinor.toString(),
        totalFeeMinor: t.totalFeeMinor.toString(),
        netAmountMinor: t.netAmountMinor.toString(),
      },
      description: t.description,
      failureReason: t.status === 'UNCERTAIN' ? null : t.failureReason,
      nextStepHint:
        t.status === 'UNCERTAIN'
          ? 'Provider response uncertain. Run reconciliation before retrying.'
          : t.nextStepHint,
      receiptAvailable: t.status === 'SUCCESS',
      createdAt: t.createdAt.toISOString(),
      settledAt: t.settledAt?.toISOString() ?? null,
    };
  }

  public async getReceipt(userId: string, transactionId: string, format: 'json' | 'pdf') {
    const detail = await this.getTransactionDetail(userId, transactionId);
    if (!detail.receiptAvailable) {
      throw new DomainError(
        'RECEIPT_NOT_AVAILABLE',
        `Receipt is only available for completed transactions (current status: ${detail.status})`,
        409,
      );
    }

    if (format === 'json') {
      return { kind: 'json' as const, receipt: detail };
    }

    const pdfBuffer = await this.documentPort.renderReceiptPdf({
      reference: detail.reference,
      providerReference: detail.providerReference,
      type: detail.type,
      status: detail.status,
      currency: detail.currency,
      grossAmountFormatted: formatMinorCurrency(
        BigInt(detail.paymentBreakdown.grossAmountMinor),
        detail.currency,
      ),
      principalFormatted: formatMinorCurrency(
        BigInt(detail.paymentBreakdown.principalMinor),
        detail.currency,
      ),
      providerFeeFormatted: formatMinorCurrency(
        BigInt(detail.paymentBreakdown.providerFeeMinor),
        detail.currency,
      ),
      platformFeeFormatted: formatMinorCurrency(
        BigInt(detail.paymentBreakdown.platformFeeMinor),
        detail.currency,
      ),
      totalFeeFormatted: formatMinorCurrency(
        BigInt(detail.paymentBreakdown.totalFeeMinor),
        detail.currency,
      ),
      netAmountFormatted: formatMinorCurrency(
        BigInt(detail.paymentBreakdown.netAmountMinor),
        detail.currency,
      ),
      sourceLabel: detail.sourceLabel,
      destinationLabel: detail.destinationLabel,
      description: detail.description,
      createdAtIso: detail.createdAt,
      settledAtIso: detail.settledAt,
    });

    return {
      kind: 'pdf' as const,
      filename: `paysplit-receipt-${detail.reference}.pdf`,
      buffer: pdfBuffer,
    };
  }

  public async exportStatement(
    userId: string,
    params: { from: Date; to: Date; format: 'csv' | 'pdf' },
  ) {
    if (params.from > params.to) {
      throw new DomainError('VALIDATION_ERROR', '"from" date must not be after "to" date', 400);
    }
    const maxSpanMs = 366 * 86_400_000;
    if (params.to.getTime() - params.from.getTime() > maxSpanMs) {
      throw new DomainError('VALIDATION_ERROR', 'Statement period cannot exceed 12 months', 400);
    }

    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new DomainError('NOT_FOUND', 'User not found', 404);

    const [salaryAcc] = await this.db
      .select()
      .from(salaryAccounts)
      .where(and(eq(salaryAccounts.userId, userId), eq(salaryAccounts.currency, user.currency)))
      .limit(1);

    const salaryLedgerId = await this.db.transaction((tx) =>
      this.ledgerService.getOrCreateUserSalaryAccountInTx(tx, userId, user.currency),
    );

    // Reconcile opening & closing directly from immutable ledger_entries on USER_SALARY_ACCOUNT
    const [openingAgg] = await this.db
      .select({
        net: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'CREDIT' THEN ${ledgerEntries.amountMinor} ELSE -${ledgerEntries.amountMinor} END), 0)::text`,
      })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.ledgerAccountId, salaryLedgerId),
          sql`${ledgerEntries.createdAt} < ${params.from}`,
        ),
      );

    const [periodAgg] = await this.db
      .select({
        credits: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'CREDIT' THEN ${ledgerEntries.amountMinor} ELSE 0 END), 0)::text`,
        debits: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'DEBIT' THEN ${ledgerEntries.amountMinor} ELSE 0 END), 0)::text`,
      })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.ledgerAccountId, salaryLedgerId),
          gte(ledgerEntries.createdAt, params.from),
          lte(ledgerEntries.createdAt, params.to),
        ),
      );

    const txRows = await this.db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          gte(transactions.createdAt, params.from),
          lte(transactions.createdAt, params.to),
        ),
      )
      .orderBy(desc(transactions.createdAt));

    const openingMinor = BigInt(openingAgg?.net ?? '0');
    const creditsMinor = BigInt(periodAgg?.credits ?? '0');
    const debitsMinor = BigInt(periodAgg?.debits ?? '0');
    const closingMinor = openingMinor + creditsMinor - debitsMinor;
    const totalFeesMinor = txRows.reduce((sum, t) => sum + t.totalFeeMinor, 0n);

    const docData: StatementDocumentData = {
      accountOwnerName: `${user.firstName} ${user.lastName}`,
      accountNumber: salaryAcc?.accountNumber ?? 'Pending Provisioning',
      currency: user.currency,
      fromIso: params.from.toISOString().slice(0, 10),
      toIso: params.to.toISOString().slice(0, 10),
      openingBalanceFormatted: formatMinorCurrency(openingMinor, user.currency),
      totalCreditsFormatted: formatMinorCurrency(creditsMinor, user.currency),
      totalDebitsFormatted: formatMinorCurrency(debitsMinor, user.currency),
      totalFeesFormatted: formatMinorCurrency(totalFeesMinor, user.currency),
      closingBalanceFormatted: formatMinorCurrency(closingMinor, user.currency),
      rows: txRows.map((t) => ({
        dateIso: t.createdAt.toISOString(),
        reference: t.reference,
        type: t.type,
        description: t.description,
        direction:
          t.type === 'SALARY_RECEIPT' || t.type === 'WALLET_TO_SALARY' || t.type === 'REVERSAL'
            ? 'CREDIT'
            : 'DEBIT',
        amountFormatted: formatMinorCurrency(t.principalMinor, t.currency),
        feeFormatted: formatMinorCurrency(t.totalFeeMinor, t.currency),
        status: t.status,
      })),
    };

    if (params.format === 'csv') {
      return {
        filename: `paysplit-statement-${docData.fromIso}-to-${docData.toIso}.csv`,
        mimeType: 'text/csv',
        buffer: await this.documentPort.renderStatementCsv(docData),
      };
    }

    return {
      filename: `paysplit-statement-${docData.fromIso}-to-${docData.toIso}.pdf`,
      mimeType: 'application/pdf',
      buffer: await this.documentPort.renderStatementPdf(docData),
    };
  }
}
