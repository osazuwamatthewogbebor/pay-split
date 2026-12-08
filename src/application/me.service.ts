import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { AppDatabase } from '../adapters/db/index.js';
import {
  beneficiaries,
  kycVerifications,
  salaryAccounts,
  sessions,
  splitExecutions,
  splitRules,
  transactions,
  users,
  wallets,
} from '../adapters/db/schema/index.js';
import { getCountryConfig, validateCountryPhone } from '../config/countries.js';
import { verifyPassword } from '../config/crypto.js';
import { DomainError } from '../domain/errors.js';
import { computeExpectedSalaryDates, getSalaryCycleStatus } from '../domain/schedule.js';
import type { AuditService } from './audit.service.js';
import type { LedgerService } from './ledger.service.js';

export class MeService {
  constructor(
    private readonly db: AppDatabase,
    private readonly ledgerService: LedgerService,
    private readonly auditService: AuditService,
  ) {}

  public async getBootstrap(userId: string) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user || user.closedAt) {
      throw new DomainError('NOT_FOUND', 'User not found', 404);
    }

    const [kyc] = await this.db
      .select()
      .from(kycVerifications)
      .where(eq(kycVerifications.userId, userId))
      .limit(1);

    const [salaryAcc] = await this.db
      .select()
      .from(salaryAccounts)
      .where(and(eq(salaryAccounts.userId, userId), eq(salaryAccounts.currency, user.currency)))
      .limit(1);

    const salaryLedgerId = await this.db.transaction((tx) =>
      this.ledgerService.getOrCreateUserSalaryAccountInTx(tx, userId, user.currency),
    );
    const salaryBalanceMinor = await this.ledgerService.getAccountBalanceInTx(this.db, salaryLedgerId);

    const emailVerified = user.emailVerifiedAt !== null;
    const profileCompleted = Boolean(user.countryCode && user.phoneNumber);
    const kycApproved = kyc?.status === 'APPROVED';
    const salaryAccountProvisioned = salaryAcc?.status === 'PROVISIONED';

    const blockedActions: string[] = [];
    if (!emailVerified) blockedActions.push('PROFILE_SETUP', 'KYC_VERIFICATION');
    if (!kycApproved) {
      blockedActions.push(
        'PROVISION_SALARY_ACCOUNT',
        'ACTIVATE_SPLIT_RULE',
        'RUN_SPLIT',
        'WALLET_TO_SALARY',
        'BENEFICIARY_TRANSFER',
      );
    }

    const nextOnboardingStep = !emailVerified
      ? 'VERIFY_EMAIL'
      : !profileCompleted
        ? 'COMPLETE_PROFILE'
        : !kycApproved
          ? 'COMPLETE_KYC'
          : !salaryAccountProvisioned
            ? 'PROVISION_SALARY_ACCOUNT'
            : user.expectedSalaryDay === null
              ? 'SET_EXPECTED_SALARY_DAY'
              : 'COMPLETE';

    const dates = computeExpectedSalaryDates(user.expectedSalaryDay, new Date(), user.timezone);

    return {
      user: {
        id: user.id,
        displayId: user.displayId,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        role: user.role,
        emailVerified,
        countryCode: user.countryCode,
        currency: user.currency,
        phoneNumber: user.phoneNumber,
        expectedSalaryDay: user.expectedSalaryDay,
        timezone: user.timezone,
        preferredLanguage: user.preferredLanguage,
        theme: user.theme,
        avatarUrl: user.avatarUrl,
        memberSince: user.createdAt.toISOString(),
      },
      onboarding: {
        emailVerified,
        profileCompleted,
        kycStatus: kyc?.status ?? 'NOT_STARTED',
        kycTier: kyc?.tier ?? 'TIER_0',
        salaryAccountProvisioned,
        expectedSalaryDaySet: user.expectedSalaryDay !== null,
        nextOnboardingStep,
        blockedActions,
      },
      salaryAccount: salaryAcc
        ? {
            status: salaryAcc.status,
            accountNumber: salaryAcc.accountNumber,
            accountName: salaryAcc.accountName,
            bankName: salaryAcc.bankName,
            currency: salaryAcc.currency,
            balanceMinor: salaryBalanceMinor.toString(),
            ...dates,
          }
        : null,
    };
  }

  public async updateProfile(
    userId: string,
    input: {
      firstName?: string;
      lastName?: string;
      countryCode?: string;
      phoneNumber?: string;
      preferredLanguage?: string;
      theme?: 'light' | 'dark' | 'system';
      avatarUrl?: string | null;
      currentPassword?: string;
    },
  ) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user || user.closedAt) throw new DomainError('NOT_FOUND', 'User not found', 404);
    if (!user.emailVerifiedAt) {
      throw new DomainError('EMAIL_NOT_VERIFIED', 'Verify your email before updating profile', 403);
    }

    const [kyc] = await this.db
      .select()
      .from(kycVerifications)
      .where(eq(kycVerifications.userId, userId))
      .limit(1);

    const nextCountry = input.countryCode ? getCountryConfig(input.countryCode).countryCode : user.countryCode;
    const nextCurrency = input.countryCode ? getCountryConfig(input.countryCode).currency : user.currency;

    let normalizedPhone = user.phoneNumber;
    if (input.phoneNumber !== undefined) {
      if (!nextCountry) {
        throw new DomainError('VALIDATION_ERROR', 'Country must be selected before phone number', 400);
      }
      normalizedPhone = validateCountryPhone(nextCountry, input.phoneNumber);
    }

    const sensitiveChange =
      (input.countryCode !== undefined && input.countryCode.toUpperCase() !== user.countryCode) ||
      (normalizedPhone !== user.phoneNumber && user.phoneNumber !== null);

    if (sensitiveChange && kyc?.status === 'APPROVED') {
      if (!input.currentPassword) {
        throw new DomainError(
          'VALIDATION_ERROR',
          'Current password confirmation is required to change country or phone number after KYC approval',
          400,
        );
      }
      const pwOk = await verifyPassword(input.currentPassword, user.passwordHash);
      if (!pwOk) {
        throw new DomainError('UNAUTHORIZED', 'Current password is incorrect', 401);
      }
    }

    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          ...(input.firstName !== undefined ? { firstName: input.firstName.trim() } : {}),
          ...(input.lastName !== undefined ? { lastName: input.lastName.trim() } : {}),
          ...(nextCountry !== null ? { countryCode: nextCountry, currency: nextCurrency } : {}),
          ...(normalizedPhone !== null ? { phoneNumber: normalizedPhone } : {}),
          ...(input.preferredLanguage !== undefined ? { preferredLanguage: input.preferredLanguage } : {}),
          ...(input.theme !== undefined ? { theme: input.theme } : {}),
          ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));

      if (sensitiveChange && kyc?.status === 'APPROVED') {
        await tx
          .update(kycVerifications)
          .set({
            status: 'REVERIFICATION_REQUIRED',
            tier: 'TIER_0',
            actionRequiredReason: 'Profile country or phone number changed; please re-verify KYC.',
            updatedAt: new Date(),
          })
          .where(eq(kycVerifications.userId, userId));
      }

      await this.auditService.logInTx(tx, {
        actorUserId: userId,
        actorRole: user.role,
        action: 'PROFILE_UPDATED',
        resourceType: 'user',
        resourceId: userId,
        metadata: { sensitiveChange },
      });
    });

    return this.getBootstrap(userId);
  }

  public async updateSalarySchedule(
    userId: string,
    input: { expectedSalaryDay: number; timezone?: string },
  ) {
    const tz = input.timezone ?? 'Africa/Lagos';
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
    } catch {
      throw new DomainError('VALIDATION_ERROR', `Invalid timezone: "${tz}"`, 400);
    }

    const dates = computeExpectedSalaryDates(input.expectedSalaryDay, new Date(), tz);
    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          expectedSalaryDay: input.expectedSalaryDay,
          timezone: tz,
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));

      await this.auditService.logInTx(tx, {
        actorUserId: userId,
        action: 'SALARY_SCHEDULE_UPDATED',
        resourceType: 'user',
        resourceId: userId,
        metadata: { expectedSalaryDay: input.expectedSalaryDay, timezone: tz },
      });
    });

    return {
      expectedSalaryDay: input.expectedSalaryDay,
      timezone: tz,
      ...dates,
      salaryCycleStatus: getSalaryCycleStatus(input.expectedSalaryDay, new Date(), false, tz),
    };
  }

  public async exportUserData(userId: string) {
    const [bootstrap, userWallets, userBeneficiaries, userRules, userSplits, userTxns] =
      await Promise.all([
        this.getBootstrap(userId),
        this.db.select().from(wallets).where(eq(wallets.userId, userId)),
        this.db
          .select({
            id: beneficiaries.id,
            name: beneficiaries.name,
            category: beneficiaries.category,
            bankName: beneficiaries.bankName,
            accountNumberMasked: beneficiaries.accountNumberMasked,
            accountName: beneficiaries.accountName,
            currency: beneficiaries.currency,
            createdAt: beneficiaries.createdAt,
          })
          .from(beneficiaries)
          .where(eq(beneficiaries.userId, userId)),
        this.db.select().from(splitRules).where(eq(splitRules.userId, userId)),
        this.db.select().from(splitExecutions).where(eq(splitExecutions.userId, userId)),
        this.db.select().from(transactions).where(eq(transactions.userId, userId)),
      ]);

    return {
      exportedAtIso: new Date().toISOString(),
      profile: bootstrap.user,
      onboarding: bootstrap.onboarding,
      wallets: userWallets.map((w) => ({
        ...w,
        targetAmountMinor: w.targetAmountMinor?.toString() ?? null,
      })),
      beneficiaries: userBeneficiaries,
      splitRules: userRules.map((r) => ({
        ...r,
        allocationValue: r.allocationValue.toString(),
      })),
      splitExecutions: userSplits.map((s) => ({
        ...s,
        salaryBasisMinor: s.salaryBasisMinor.toString(),
        totalWalletAllocatedMinor: s.totalWalletAllocatedMinor.toString(),
        totalBeneficiaryRequestedMinor: s.totalBeneficiaryRequestedMinor.toString(),
        remainingSalaryMinor: s.remainingSalaryMinor.toString(),
      })),
      transactions: userTxns.map((t) => ({
        ...t,
        grossAmountMinor: t.grossAmountMinor.toString(),
        principalMinor: t.principalMinor.toString(),
        providerFeeMinor: t.providerFeeMinor.toString(),
        platformFeeMinor: t.platformFeeMinor.toString(),
        totalFeeMinor: t.totalFeeMinor.toString(),
        netAmountMinor: t.netAmountMinor.toString(),
      })),
    };
  }

  public async closeAccount(userId: string, currentPassword: string): Promise<{ closed: true }> {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user || user.closedAt) throw new DomainError('NOT_FOUND', 'User not found', 404);

    const pwOk = await verifyPassword(currentPassword, user.passwordHash);
    if (!pwOk) throw new DomainError('UNAUTHORIZED', 'Current password is incorrect', 401);

    const salaryLedgerId = await this.db.transaction((tx) =>
      this.ledgerService.getOrCreateUserSalaryAccountInTx(tx, userId, user.currency),
    );
    const salaryBal = await this.ledgerService.getAccountBalanceInTx(this.db, salaryLedgerId);
    if (salaryBal > 0n) {
      throw new DomainError(
        'WALLET_NOT_EMPTY',
        'Cannot close account while Salary Account has a non-zero balance',
        409,
      );
    }

    const activeWallets = await this.db
      .select()
      .from(wallets)
      .where(and(eq(wallets.userId, userId), isNull(wallets.deletedAt)));
    for (const w of activeWallets) {
      const wBal = await this.ledgerService.getAccountBalanceInTx(this.db, w.ledgerAccountId);
      if (wBal > 0n) {
        throw new DomainError(
          'WALLET_NOT_EMPTY',
          `Cannot close account while wallet "${w.name}" has a non-zero balance`,
          409,
        );
      }
    }

    const pendingTxns = await this.db
      .select({ id: transactions.id })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          inArray(transactions.status, ['PENDING', 'UNCERTAIN', 'RETRYING']),
        ),
      )
      .limit(1);

    if (pendingTxns.length > 0) {
      throw new DomainError(
        'CONFLICT',
        'Cannot close account while transactions are pending settlement',
        409,
      );
    }

    const now = new Date();
    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          closedAt: now,
          email: `closed+${user.id}@closed.paysplit.local`,
          phoneNumber: null,
          avatarUrl: null,
          updatedAt: now,
        })
        .where(eq(users.id, userId));

      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));

      await tx
        .update(splitRules)
        .set({ status: 'ARCHIVED', deletedAt: now })
        .where(and(eq(splitRules.userId, userId), isNull(splitRules.deletedAt)));

      await this.auditService.logInTx(tx, {
        actorUserId: userId,
        actorRole: user.role,
        action: 'ACCOUNT_CLOSED',
        resourceType: 'user',
        resourceId: userId,
      });
    });

    return { closed: true };
  }
}
