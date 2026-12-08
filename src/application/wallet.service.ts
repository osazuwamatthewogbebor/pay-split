import crypto from 'node:crypto';
import { and, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import type { AppDatabase } from '../adapters/db/index.js';
import {
  splitRules,
  transactions,
  users,
  wallets,
} from '../adapters/db/schema/index.js';
import type { WalletCategory } from '../config/countries.js';
import { DomainError } from '../domain/errors.js';
import type { FeeCalculator } from '../domain/fees.js';
import type { AuditService } from './audit.service.js';
import type { LedgerService } from './ledger.service.js';

export class WalletService {
  constructor(
    private readonly db: AppDatabase,
    private readonly ledgerService: LedgerService,
    private readonly feeCalculator: FeeCalculator,
    private readonly auditService: AuditService,
  ) {}

  public async listWallets(userId: string) {
    const rows = await this.db
      .select()
      .from(wallets)
      .where(and(eq(wallets.userId, userId), isNull(wallets.deletedAt)))
      .orderBy(desc(wallets.createdAt));

    const rules = await this.db
      .select()
      .from(splitRules)
      .where(
        and(
          eq(splitRules.userId, userId),
          eq(splitRules.destinationType, 'WALLET'),
          isNull(splitRules.deletedAt),
        ),
      );
    const ruleByDest = new Map(rules.map((r) => [r.destinationId, r]));

    return Promise.all(
      rows.map(async (w) => {
        const totals = await this.ledgerService.getWalletTotalsInTx(this.db, w.ledgerAccountId);
        const linkedRule = ruleByDest.get(w.id);
        const targetProgressPct =
          w.targetAmountMinor && w.targetAmountMinor > 0n
            ? Math.min(
                100,
                Number((totals.availableBalanceMinor * 10_000n) / w.targetAmountMinor) / 100,
              )
            : null;

        return {
          id: w.id,
          name: w.name,
          category: w.category,
          currency: w.currency,
          accentColor: w.accentColor,
          description: w.description,
          targetAmountMinor: w.targetAmountMinor?.toString() ?? null,
          availableBalanceMinor: totals.availableBalanceMinor.toString(),
          targetProgressPct,
          linkedRuleId: linkedRule?.id ?? null,
          createdAt: w.createdAt.toISOString(),
        };
      }),
    );
  }

  public async createWallet(
    userId: string,
    input: {
      name: string;
      category: WalletCategory;
      targetAmountMinor?: bigint | null;
      accentColor?: string;
      description?: string;
    },
  ) {
    if (input.targetAmountMinor !== undefined && input.targetAmountMinor !== null && input.targetAmountMinor <= 0n) {
      throw new DomainError('VALIDATION_ERROR', 'Target amount must be positive', 400);
    }

    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new DomainError('NOT_FOUND', 'User not found', 404);

    const walletId = await this.db.transaction(async (tx) => {
      const ledgerAccountId = await this.ledgerService.createWalletLedgerAccountInTx(
        tx,
        userId,
        user.currency,
      );

      const [created] = await tx
        .insert(wallets)
        .values({
          userId,
          currency: user.currency,
          name: input.name.trim(),
          category: input.category,
          targetAmountMinor: input.targetAmountMinor ?? null,
          accentColor: input.accentColor ?? 'green',
          description: input.description?.trim() ?? null,
          ledgerAccountId,
        })
        .returning({ id: wallets.id });

      if (!created) throw new DomainError('INTERNAL_ERROR', 'Failed to create wallet', 500);

      await this.auditService.logInTx(tx, {
        actorUserId: userId,
        actorRole: user.role,
        action: 'WALLET_CREATED',
        resourceType: 'wallet',
        resourceId: created.id,
        metadata: { name: input.name, category: input.category },
      });

      return created.id;
    });

    return this.getWalletDetail(userId, walletId);
  }

  public async getWalletDetail(userId: string, walletId: string) {
    const [w] = await this.db
      .select()
      .from(wallets)
      .where(and(eq(wallets.id, walletId), eq(wallets.userId, userId), isNull(wallets.deletedAt)))
      .limit(1);
    if (!w) throw new DomainError('NOT_FOUND', 'Wallet not found', 404);

    const [totals, linkedRuleRow, pendingRow, recentTxns] = await Promise.all([
      this.ledgerService.getWalletTotalsInTx(this.db, w.ledgerAccountId),
      this.db
        .select()
        .from(splitRules)
        .where(
          and(
            eq(splitRules.userId, userId),
            eq(splitRules.destinationType, 'WALLET'),
            eq(splitRules.destinationId, w.id),
            isNull(splitRules.deletedAt),
          ),
        )
        .limit(1),
      this.db
        .select({
          pending: sql<string>`COALESCE(SUM(${transactions.principalMinor}), 0)::text`,
        })
        .from(transactions)
        .where(and(eq(transactions.walletId, w.id), eq(transactions.status, 'PENDING'))),
      this.db
        .select()
        .from(transactions)
        .where(eq(transactions.walletId, w.id))
        .orderBy(desc(transactions.createdAt))
        .limit(10),
    ]);

    const linkedRule = linkedRuleRow[0];
    const targetProgressPct =
      w.targetAmountMinor && w.targetAmountMinor > 0n
        ? Math.min(
            100,
            Number((totals.availableBalanceMinor * 10_000n) / w.targetAmountMinor) / 100,
          )
        : null;

    return {
      id: w.id,
      name: w.name,
      category: w.category,
      currency: w.currency,
      accentColor: w.accentColor,
      description: w.description,
      targetAmountMinor: w.targetAmountMinor?.toString() ?? null,
      targetProgressPct,
      availableBalanceMinor: totals.availableBalanceMinor.toString(),
      totalAllocatedMinor: totals.totalAllocatedMinor.toString(),
      totalMovedToSalaryMinor: totals.totalMovedToSalaryMinor.toString(),
      pendingMinor: pendingRow[0]?.pending ?? '0',
      linkedRule: linkedRule
        ? {
            id: linkedRule.id,
            ruleName: linkedRule.ruleName,
            allocationMethod: linkedRule.allocationMethod,
            allocationValue: linkedRule.allocationValue.toString(),
            priority: linkedRule.priority,
            status: linkedRule.status,
          }
        : null,
      recentTransactions: recentTxns.map((t) => ({
        id: t.id,
        reference: t.reference,
        type: t.type,
        status: t.status,
        principalMinor: t.principalMinor.toString(),
        description: t.description,
        createdAt: t.createdAt.toISOString(),
      })),
      createdAt: w.createdAt.toISOString(),
      updatedAt: w.updatedAt.toISOString(),
    };
  }

  public async updateWallet(
    userId: string,
    walletId: string,
    input: {
      name?: string;
      category?: WalletCategory;
      targetAmountMinor?: bigint | null;
      accentColor?: string;
      description?: string | null;
    },
  ) {
    if (input.targetAmountMinor !== undefined && input.targetAmountMinor !== null && input.targetAmountMinor <= 0n) {
      throw new DomainError('VALIDATION_ERROR', 'Target amount must be positive', 400);
    }

    const updated = await this.db
      .update(wallets)
      .set({
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.targetAmountMinor !== undefined ? { targetAmountMinor: input.targetAmountMinor } : {}),
        ...(input.accentColor !== undefined ? { accentColor: input.accentColor } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(wallets.id, walletId), eq(wallets.userId, userId), isNull(wallets.deletedAt)))
      .returning({ id: wallets.id });

    if (updated.length === 0) throw new DomainError('NOT_FOUND', 'Wallet not found', 404);
    return this.getWalletDetail(userId, walletId);
  }

  public async deleteWallet(userId: string, walletId: string): Promise<{ deleted: true }> {
    const [w] = await this.db
      .select()
      .from(wallets)
      .where(and(eq(wallets.id, walletId), eq(wallets.userId, userId), isNull(wallets.deletedAt)))
      .limit(1);
    if (!w) throw new DomainError('NOT_FOUND', 'Wallet not found', 404);

    const balance = await this.ledgerService.getAccountBalanceInTx(this.db, w.ledgerAccountId);
    if (balance > 0n) {
      throw new DomainError(
        'WALLET_NOT_EMPTY',
        'Cannot delete a wallet with a non-zero balance. Move funds back to your salary account first.',
        409,
      );
    }

    const now = new Date();
    await this.db.transaction(async (tx) => {
      await tx.update(wallets).set({ deletedAt: now, updatedAt: now }).where(eq(wallets.id, w.id));
      await tx
        .update(splitRules)
        .set({ status: 'ARCHIVED', deletedAt: now, updatedAt: now })
        .where(
          and(
            eq(splitRules.userId, userId),
            eq(splitRules.destinationType, 'WALLET'),
            eq(splitRules.destinationId, w.id),
            isNull(splitRules.deletedAt),
          ),
        );
      await this.auditService.logInTx(tx, {
        actorUserId: userId,
        action: 'WALLET_DELETED',
        resourceType: 'wallet',
        resourceId: w.id,
      });
    });

    return { deleted: true };
  }

  public async getWalletTransactions(
    userId: string,
    walletId: string,
    params: { direction: 'all' | 'in' | 'out'; q?: string; page: number; limit: number },
  ) {
    const [w] = await this.db
      .select({ id: wallets.id })
      .from(wallets)
      .where(and(eq(wallets.id, walletId), eq(wallets.userId, userId), isNull(wallets.deletedAt)))
      .limit(1);
    if (!w) throw new DomainError('NOT_FOUND', 'Wallet not found', 404);

    const conditions = [eq(transactions.walletId, walletId), eq(transactions.userId, userId)];
    if (params.direction === 'in') {
      conditions.push(eq(transactions.type, 'WALLET_ALLOCATION'));
    } else if (params.direction === 'out') {
      conditions.push(eq(transactions.type, 'WALLET_TO_SALARY'));
    }
    if (params.q && params.q.trim() !== '') {
      const pattern = `%${params.q.trim()}%`;
      const cond = or(ilike(transactions.reference, pattern), ilike(transactions.description, pattern));
      if (cond) conditions.push(cond);
    }

    const offset = (params.page - 1) * params.limit;
    const rows = await this.db
      .select()
      .from(transactions)
      .where(and(...conditions))
      .orderBy(desc(transactions.createdAt))
      .limit(params.limit)
      .offset(offset);

    return {
      items: rows.map((t) => ({
        id: t.id,
        reference: t.reference,
        type: t.type,
        status: t.status,
        principalMinor: t.principalMinor.toString(),
        totalFeeMinor: t.totalFeeMinor.toString(),
        description: t.description,
        createdAt: t.createdAt.toISOString(),
      })),
      page: params.page,
      limit: params.limit,
    };
  }

  public async quoteMoveToSalary(userId: string, walletId: string, amountMinor: bigint) {
    const detail = await this.getWalletDetail(userId, walletId);
    const quote = this.feeCalculator.quoteWalletToSalary(amountMinor);
    const available = BigInt(detail.availableBalanceMinor);
    const canExecute = available >= quote.grossDebitMinor;

    return {
      sourceWallet: { id: detail.id, name: detail.name, availableBalanceMinor: detail.availableBalanceMinor },
      destinationSalaryAccount: { currency: detail.currency },
      feeBreakdown: {
        ...quote,
        principalMinor: quote.principalMinor.toString(),
        providerFeeMinor: quote.providerFeeMinor.toString(),
        platformFeeMinor: quote.platformFeeMinor.toString(),
        totalFeeMinor: quote.totalFeeMinor.toString(),
        grossDebitMinor: quote.grossDebitMinor.toString(),
        netCreditMinor: quote.netCreditMinor.toString(),
      },
      canExecute,
      blockingReason: canExecute ? null : 'Requested amount exceeds available wallet balance',
    };
  }

  public async moveToSalary(userId: string, walletId: string, amountMinor: bigint) {
    const quote = this.feeCalculator.quoteWalletToSalary(amountMinor);

    return this.db.transaction(async (tx) => {
      const [w] = await tx
        .select()
        .from(wallets)
        .where(and(eq(wallets.id, walletId), eq(wallets.userId, userId), isNull(wallets.deletedAt)))
        .limit(1);
      if (!w) throw new DomainError('NOT_FOUND', 'Wallet not found', 404);

      const salaryLedgerId = await this.ledgerService.getOrCreateUserSalaryAccountInTx(
        tx,
        userId,
        w.currency,
      );
      const sys = await this.ledgerService.ensureSystemAccountsInTx(tx, w.currency);
      const reference = `W2S-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

      const [txRow] = await tx
        .insert(transactions)
        .values({
          userId,
          reference,
          currency: w.currency,
          type: 'WALLET_TO_SALARY',
          status: 'SUCCESS',
          sourceLedgerAccountId: w.ledgerAccountId,
          destinationLedgerAccountId: salaryLedgerId,
          walletId: w.id,
          grossAmountMinor: quote.grossDebitMinor,
          principalMinor: quote.principalMinor,
          providerFeeMinor: 0n,
          platformFeeMinor: quote.platformFeeMinor,
          totalFeeMinor: quote.totalFeeMinor,
          netAmountMinor: quote.netCreditMinor,
          description: `Internal move from ${w.name} wallet to Salary Account`,
          settledAt: new Date(),
        })
        .returning();

      if (!txRow) throw new DomainError('INTERNAL_ERROR', 'Failed to create transaction', 500);

      const lines = [
        {
          ledgerAccountId: w.ledgerAccountId,
          currency: w.currency,
          direction: 'DEBIT' as const,
          amountMinor: quote.grossDebitMinor,
        },
        {
          ledgerAccountId: salaryLedgerId,
          currency: w.currency,
          direction: 'CREDIT' as const,
          amountMinor: quote.netCreditMinor,
        },
        ...(quote.platformFeeMinor > 0n
          ? [
              {
                ledgerAccountId: sys.platformRevenueId,
                currency: w.currency,
                direction: 'CREDIT' as const,
                amountMinor: quote.platformFeeMinor,
              },
            ]
          : []),
      ];

      await this.ledgerService.postJournalInTx(tx, {
        reference: `JRN-${reference}`,
        currency: w.currency,
        journalType: 'WALLET_TO_SALARY',
        description: txRow.description,
        sourceTransactionId: txRow.id,
        lines,
      });

      await this.auditService.logInTx(tx, {
        actorUserId: userId,
        action: 'WALLET_MOVED_TO_SALARY',
        resourceType: 'wallet',
        resourceId: w.id,
        metadata: { reference, amountMinor: amountMinor.toString() },
      });

      return {
        transactionId: txRow.id,
        reference: txRow.reference,
        status: txRow.status,
        principalMinor: txRow.principalMinor.toString(),
        totalFeeMinor: txRow.totalFeeMinor.toString(),
        netCreditedMinor: txRow.netAmountMinor.toString(),
      };
    });
  }
}
