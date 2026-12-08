import { and, desc, eq, isNull } from 'drizzle-orm';
import type { AppDatabase } from '../adapters/db/index.js';
import {
  beneficiaries,
  splitRules,
  transactions,
  users,
} from '../adapters/db/schema/index.js';
import type { RegionPaymentRouter } from '../adapters/payments/router.js';
import type { BeneficiaryCategory } from '../config/countries.js';
import { encryptAes256Gcm, hmacSha256Hex, maskIdentifier } from '../config/crypto.js';
import { DomainError } from '../domain/errors.js';
import type { AuditService } from './audit.service.js';

export class BeneficiaryService {
  constructor(
    private readonly db: AppDatabase,
    private readonly paymentRouter: RegionPaymentRouter,
    private readonly encryptionKeyHex: string,
    private readonly hmacSecret: string,
    private readonly auditService: AuditService,
  ) {}

  public async lookupAccount(userId: string, input: { bankCode: string; accountNumber: string }) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    const country = user?.countryCode ?? 'NG';
    const adapter = this.paymentRouter.resolveForCountry(country);

    const [banks, resolved] = await Promise.all([
      adapter.listBanks(country),
      adapter.resolveBankAccount(input.bankCode, input.accountNumber),
    ]);
    const bank = banks.find((b) => b.code === input.bankCode);

    return {
      bankCode: input.bankCode,
      bankName: bank?.name ?? 'Unknown Bank',
      accountNumberMasked: maskIdentifier(resolved.accountNumber, 4),
      accountName: resolved.accountName,
    };
  }

  public async listBeneficiaries(userId: string) {
    const rows = await this.db
      .select()
      .from(beneficiaries)
      .where(and(eq(beneficiaries.userId, userId), isNull(beneficiaries.deletedAt)))
      .orderBy(desc(beneficiaries.createdAt));

    const rules = await this.db
      .select()
      .from(splitRules)
      .where(
        and(
          eq(splitRules.userId, userId),
          eq(splitRules.destinationType, 'BENEFICIARY'),
          isNull(splitRules.deletedAt),
        ),
      );
    const ruleByDest = new Map(rules.map((r) => [r.destinationId, r]));

    return rows.map((b) => ({
      id: b.id,
      name: b.name,
      category: b.category,
      currency: b.currency,
      bankCode: b.bankCode,
      bankName: b.bankName,
      accountNumberMasked: b.accountNumberMasked,
      accountName: b.accountName,
      narration: b.narration,
      linkedRuleId: ruleByDest.get(b.id)?.id ?? null,
      createdAt: b.createdAt.toISOString(),
    }));
  }

  public async createBeneficiary(
    userId: string,
    input: {
      name: string;
      category: BeneficiaryCategory;
      bankCode: string;
      bankName?: string;
      accountNumber: string;
      narration?: string;
    },
  ) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new DomainError('NOT_FOUND', 'User not found', 404);

    const countryCode = user.countryCode ?? 'NG';
    const adapter = this.paymentRouter.resolveForCountry(countryCode);

    const [banks, resolved] = await Promise.all([
      adapter.listBanks(countryCode),
      adapter.resolveBankAccount(input.bankCode, input.accountNumber),
    ]);
    const matchedBank = banks.find((b) => b.code === input.bankCode);
    const bankName = input.bankName ?? matchedBank?.name ?? 'Bank';

    const recipient = await adapter.createTransferRecipient({
      name: resolved.accountName,
      accountNumber: resolved.accountNumber,
      bankCode: input.bankCode,
      currency: user.currency,
    });

    const id = await this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(beneficiaries)
        .values({
          userId,
          countryCode,
          currency: user.currency,
          payoutRail: 'NUBAN',
          name: input.name.trim(),
          category: input.category,
          bankCode: input.bankCode,
          bankName,
          accountNumberEncrypted: encryptAes256Gcm(resolved.accountNumber, this.encryptionKeyHex),
          accountNumberHash: hmacSha256Hex(this.hmacSecret, `${input.bankCode}:${resolved.accountNumber}`),
          accountNumberMasked: maskIdentifier(resolved.accountNumber, 4),
          accountName: resolved.accountName,
          narration: input.narration?.trim() ?? null,
          provider: adapter.providerName,
          providerRecipientCode: recipient.recipientCode,
        })
        .returning({ id: beneficiaries.id });

      if (!created) throw new DomainError('INTERNAL_ERROR', 'Failed to create beneficiary', 500);

      await this.auditService.logInTx(tx, {
        actorUserId: userId,
        actorRole: user.role,
        action: 'BENEFICIARY_CREATED',
        resourceType: 'beneficiary',
        resourceId: created.id,
        metadata: { bankCode: input.bankCode, masked: maskIdentifier(resolved.accountNumber, 4) },
      });

      return created.id;
    });

    return this.getBeneficiaryDetail(userId, id);
  }

  public async getBeneficiaryDetail(userId: string, beneficiaryId: string) {
    const [b] = await this.db
      .select()
      .from(beneficiaries)
      .where(
        and(
          eq(beneficiaries.id, beneficiaryId),
          eq(beneficiaries.userId, userId),
          isNull(beneficiaries.deletedAt),
        ),
      )
      .limit(1);
    if (!b) throw new DomainError('NOT_FOUND', 'Beneficiary not found', 404);

    const [linkedRuleRow, recentTransfers] = await Promise.all([
      this.db
        .select()
        .from(splitRules)
        .where(
          and(
            eq(splitRules.userId, userId),
            eq(splitRules.destinationType, 'BENEFICIARY'),
            eq(splitRules.destinationId, b.id),
            isNull(splitRules.deletedAt),
          ),
        )
        .limit(1),
      this.db
        .select()
        .from(transactions)
        .where(eq(transactions.beneficiaryId, b.id))
        .orderBy(desc(transactions.createdAt))
        .limit(10),
    ]);

    const linkedRule = linkedRuleRow[0];
    return {
      id: b.id,
      name: b.name,
      category: b.category,
      countryCode: b.countryCode,
      currency: b.currency,
      bankCode: b.bankCode,
      bankName: b.bankName,
      accountNumberMasked: b.accountNumberMasked,
      accountName: b.accountName,
      narration: b.narration,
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
      recentTransfers: recentTransfers.map((t) => ({
        id: t.id,
        reference: t.reference,
        status: t.status,
        principalMinor: t.principalMinor.toString(),
        totalFeeMinor: t.totalFeeMinor.toString(),
        createdAt: t.createdAt.toISOString(),
      })),
      createdAt: b.createdAt.toISOString(),
      updatedAt: b.updatedAt.toISOString(),
    };
  }

  public async updateBeneficiary(
    userId: string,
    beneficiaryId: string,
    input: {
      name?: string;
      category?: BeneficiaryCategory;
      bankCode?: string;
      accountNumber?: string;
      narration?: string | null;
    },
  ) {
    const [existing] = await this.db
      .select()
      .from(beneficiaries)
      .where(
        and(
          eq(beneficiaries.id, beneficiaryId),
          eq(beneficiaries.userId, userId),
          isNull(beneficiaries.deletedAt),
        ),
      )
      .limit(1);
    if (!existing) throw new DomainError('NOT_FOUND', 'Beneficiary not found', 404);

    let bankPatch: Partial<typeof beneficiaries.$inferInsert> = {};
    if (input.bankCode || input.accountNumber) {
      const bankCode = input.bankCode ?? existing.bankCode;
      if (!input.accountNumber) {
        throw new DomainError(
          'VALIDATION_ERROR',
          'Account number is required when changing bank code',
          400,
        );
      }
      const adapter = this.paymentRouter.resolveForCountry(existing.countryCode);
      const [banks, resolved] = await Promise.all([
        adapter.listBanks(existing.countryCode),
        adapter.resolveBankAccount(bankCode, input.accountNumber),
      ]);
      const bank = banks.find((b) => b.code === bankCode);
      const recipient = await adapter.createTransferRecipient({
        name: resolved.accountName,
        accountNumber: resolved.accountNumber,
        bankCode,
        currency: existing.currency,
      });

      bankPatch = {
        bankCode,
        bankName: bank?.name ?? existing.bankName,
        accountNumberEncrypted: encryptAes256Gcm(resolved.accountNumber, this.encryptionKeyHex),
        accountNumberHash: hmacSha256Hex(this.hmacSecret, `${bankCode}:${resolved.accountNumber}`),
        accountNumberMasked: maskIdentifier(resolved.accountNumber, 4),
        accountName: resolved.accountName,
        providerRecipientCode: recipient.recipientCode,
      };
    }

    await this.db
      .update(beneficiaries)
      .set({
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.narration !== undefined ? { narration: input.narration } : {}),
        ...bankPatch,
        updatedAt: new Date(),
      })
      .where(eq(beneficiaries.id, existing.id));

    return this.getBeneficiaryDetail(userId, existing.id);
  }

  public async deleteBeneficiary(userId: string, beneficiaryId: string): Promise<{ deleted: true }> {
    const [b] = await this.db
      .select()
      .from(beneficiaries)
      .where(
        and(
          eq(beneficiaries.id, beneficiaryId),
          eq(beneficiaries.userId, userId),
          isNull(beneficiaries.deletedAt),
        ),
      )
      .limit(1);
    if (!b) throw new DomainError('NOT_FOUND', 'Beneficiary not found', 404);

    const now = new Date();
    await this.db.transaction(async (tx) => {
      await tx
        .update(beneficiaries)
        .set({ deletedAt: now, updatedAt: now })
        .where(eq(beneficiaries.id, b.id));
      await tx
        .update(splitRules)
        .set({ status: 'ARCHIVED', deletedAt: now, updatedAt: now })
        .where(
          and(
            eq(splitRules.userId, userId),
            eq(splitRules.destinationType, 'BENEFICIARY'),
            eq(splitRules.destinationId, b.id),
            isNull(splitRules.deletedAt),
          ),
        );
      await this.auditService.logInTx(tx, {
        actorUserId: userId,
        action: 'BENEFICIARY_DELETED',
        resourceType: 'beneficiary',
        resourceId: b.id,
      });
    });

    return { deleted: true };
  }

  public async getBeneficiaryTransactions(
    userId: string,
    beneficiaryId: string,
    params: { page: number; limit: number },
  ) {
    const [b] = await this.db
      .select({ id: beneficiaries.id })
      .from(beneficiaries)
      .where(eq(beneficiaries.id, beneficiaryId))
      .limit(1);
    if (!b) throw new DomainError('NOT_FOUND', 'Beneficiary not found', 404);

    const offset = (params.page - 1) * params.limit;
    const rows = await this.db
      .select()
      .from(transactions)
      .where(and(eq(transactions.beneficiaryId, beneficiaryId), eq(transactions.userId, userId)))
      .orderBy(desc(transactions.createdAt))
      .limit(params.limit)
      .offset(offset);

    return {
      items: rows.map((t) => ({
        id: t.id,
        reference: t.reference,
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
}
