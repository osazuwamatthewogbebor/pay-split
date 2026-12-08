import { eq } from 'drizzle-orm';
import type { AppDatabase } from '../adapters/db/index.js';
import { kycVerifications, users } from '../adapters/db/schema/index.js';
import type { RegionVerificationRouter } from '../adapters/kyc/router.js';
import { getCountryConfig } from '../config/countries.js';
import {
  decryptAes256Gcm,
  encryptAes256Gcm,
  hmacSha256Hex,
  maskIdentifier,
} from '../config/crypto.js';
import { DomainError } from '../domain/errors.js';
import { computeOverallKycStatus, getTierLimits } from '../domain/kyc-policy.js';
import type { KycIdentityMethod } from '../ports/verification.port.js';
import type { AuditService } from './audit.service.js';
import type { NotificationService } from './notification.service.js';

export class KycService {
  constructor(
    private readonly db: AppDatabase,
    private readonly router: RegionVerificationRouter,
    private readonly encryptionKeyHex: string,
    private readonly hmacSecret: string,
    private readonly notificationService: NotificationService,
    private readonly auditService: AuditService,
  ) {}

  public async getStatus(userId: string) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new DomainError('NOT_FOUND', 'User not found', 404);

    const [kyc] = await this.db
      .select()
      .from(kycVerifications)
      .where(eq(kycVerifications.userId, userId))
      .limit(1);

    const status = kyc?.status ?? 'NOT_STARTED';
    const tier = kyc?.tier ?? 'TIER_0';
    const limits = getTierLimits(tier, user.currency);

    const nextStep =
      status === 'APPROVED'
        ? 'KYC complete. You can provision your salary account and activate split rules.'
        : kyc?.identityStatus !== 'APPROVED'
          ? 'Submit your identity verification details (BVN or NIN for Nigeria).'
          : kyc.livenessStatus !== 'APPROVED'
            ? 'Complete biometric liveness verification.'
            : kyc.actionRequiredReason ?? 'Follow provider instructions to complete verification.';

    return {
      status,
      identityStatus: kyc?.identityStatus ?? 'NOT_STARTED',
      livenessStatus: kyc?.livenessStatus ?? 'NOT_STARTED',
      tier,
      countryCode: kyc?.countryCode ?? user.countryCode ?? 'NG',
      provider: kyc?.provider ?? 'dojah',
      identityMethod: kyc?.identityMethod ?? null,
      maskedIdentifier: kyc?.identifierLast4 ? `*******${kyc.identifierLast4}` : null,
      actionRequiredReason: kyc?.actionRequiredReason ?? null,
      rejectionReason: kyc?.rejectionReason ?? null,
      verifiedAt: kyc?.verifiedAt?.toISOString() ?? null,
      nextStep,
      limits: {
        singleTransferMaxMinor: limits.singleTransferMaxMinor.toString(),
        dailyTransferMaxMinor: limits.dailyTransferMaxMinor.toString(),
      },
    };
  }

  public async submitIdentity(
    userId: string,
    input: { method: KycIdentityMethod; identifier: string; dateOfBirth?: string },
  ) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new DomainError('NOT_FOUND', 'User not found', 404);
    if (!user.emailVerifiedAt) {
      throw new DomainError('EMAIL_NOT_VERIFIED', 'Verify your email before starting KYC', 403);
    }
    const countryCode = user.countryCode;
    if (!countryCode || !user.phoneNumber) {
      throw new DomainError(
        'VALIDATION_ERROR',
        'Complete profile setup (country and phone number) before starting KYC',
        400,
      );
    }

    const countryCfg = getCountryConfig(countryCode);
    if (!countryCfg.selectableIdentityMethods.includes(input.method)) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `Method ${input.method} is not valid for ${countryCfg.countryName}`,
        400,
      );
    }

    const adapter = this.router.resolve(countryCode);
    const result = await adapter.startIdentityCheck({
      userId,
      countryCode,
      method: input.method,
      identifier: input.identifier,
      firstName: user.firstName,
      lastName: user.lastName,
      dateOfBirth: input.dateOfBirth,
    });

    const cleanId = input.identifier.trim();
    const last4 = cleanId.slice(-4);
    const idHash = hmacSha256Hex(this.hmacSecret, `${countryCode}:${input.method}:${cleanId}`);
    const encryptedPayload = encryptAes256Gcm(
      JSON.stringify({ method: input.method, identifier: cleanId, dateOfBirth: input.dateOfBirth }),
      this.encryptionKeyHex,
    );

    const [existing] = await this.db
      .select()
      .from(kycVerifications)
      .where(eq(kycVerifications.userId, userId))
      .limit(1);

    const livenessStatus = existing?.livenessStatus ?? 'NOT_STARTED';
    const overallStatus = computeOverallKycStatus(result.identityStatus, livenessStatus);
    const tier = overallStatus === 'APPROVED' ? 'TIER_1' : 'TIER_0';

    await this.db.transaction(async (tx) => {
      await tx
        .update(kycVerifications)
        .set({
          countryCode,
          provider: result.provider,
          providerReference: result.providerReference,
          identityMethod: input.method,
          identityStatus: result.identityStatus,
          status: overallStatus,
          tier,
          identifierLast4: last4,
          identifierHash: idHash,
          encryptedPayload,
          actionRequiredReason: result.challengeRequired
            ? result.challengeHint ?? 'Enter verification code'
            : null,
          rejectionReason: result.identityStatus === 'REJECTED' ? result.reason ?? 'Identity check rejected' : null,
          verifiedAt: overallStatus === 'APPROVED' ? new Date() : null,
          updatedAt: new Date(),
        })
        .where(eq(kycVerifications.userId, userId));

      await this.auditService.logInTx(tx, {
        actorUserId: userId,
        actorRole: user.role,
        action: 'KYC_IDENTITY_SUBMITTED',
        resourceType: 'kyc',
        resourceId: userId,
        metadata: {
          method: input.method,
          maskedIdentifier: maskIdentifier(cleanId),
          identityStatus: result.identityStatus,
        },
      });
    });

    return this.getStatus(userId);
  }

  public async verifyChallengeCode(userId: string, code: string) {
    const [kyc] = await this.db
      .select()
      .from(kycVerifications)
      .where(eq(kycVerifications.userId, userId))
      .limit(1);
    if (!kyc || !kyc.providerReference) {
      throw new DomainError('VALIDATION_ERROR', 'No identity challenge is pending', 400);
    }

    const adapter = this.router.resolve(kyc.countryCode);
    const res = await adapter.verifyChallengeCode({
      providerReference: kyc.providerReference,
      code,
    });
    const overallStatus = computeOverallKycStatus(res.identityStatus, kyc.livenessStatus);

    await this.db
      .update(kycVerifications)
      .set({
        identityStatus: res.identityStatus,
        status: overallStatus,
        actionRequiredReason: res.reason ?? null,
        updatedAt: new Date(),
      })
      .where(eq(kycVerifications.userId, userId));

    return this.getStatus(userId);
  }

  public async submitLiveness(userId: string, selfieBase64OrUrl: string) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new DomainError('NOT_FOUND', 'User not found', 404);

    const [kyc] = await this.db
      .select()
      .from(kycVerifications)
      .where(eq(kycVerifications.userId, userId))
      .limit(1);

    if (!kyc || kyc.identityStatus !== 'APPROVED' || !kyc.encryptedPayload || !kyc.identityMethod) {
      throw new DomainError(
        'VALIDATION_ERROR',
        'Complete and pass identity verification before submitting liveness check',
        400,
      );
    }

    const decrypted = JSON.parse(
      decryptAes256Gcm(kyc.encryptedPayload, this.encryptionKeyHex),
    ) as { identifier: string };

    const adapter = this.router.resolve(kyc.countryCode);
    const liveRes = await adapter.submitLiveness({
      userId,
      providerReference: kyc.providerReference ?? undefined,
      selfieBase64OrUrl,
      method: kyc.identityMethod,
      identifier: decrypted.identifier,
    });

    const overallStatus = computeOverallKycStatus(kyc.identityStatus, liveRes.livenessStatus);
    const tier = overallStatus === 'APPROVED' ? 'TIER_1' : 'TIER_0';

    await this.db.transaction(async (tx) => {
      await tx
        .update(kycVerifications)
        .set({
          livenessStatus: liveRes.livenessStatus,
          status: overallStatus,
          tier,
          providerReference: liveRes.providerReference,
          actionRequiredReason: liveRes.livenessStatus === 'ACTION_REQUIRED' ? liveRes.reason ?? null : null,
          rejectionReason: liveRes.livenessStatus === 'REJECTED' ? liveRes.reason ?? null : null,
          verifiedAt: overallStatus === 'APPROVED' ? new Date() : null,
          updatedAt: new Date(),
        })
        .where(eq(kycVerifications.userId, userId));

      await this.auditService.logInTx(tx, {
        actorUserId: userId,
        actorRole: user.role,
        action: 'KYC_LIVENESS_SUBMITTED',
        resourceType: 'kyc',
        resourceId: userId,
        metadata: { livenessStatus: liveRes.livenessStatus, overallStatus },
      });

      if (overallStatus === 'APPROVED' || overallStatus === 'REJECTED' || overallStatus === 'ACTION_REQUIRED') {
        await this.notificationService.enqueueInSavepoint(tx, {
          userId,
          toEmail: user.email,
          firstName: user.firstName,
          eventType: 'KYC_RESULT',
          dedupeKey: `kyc:${userId}:${overallStatus}:${Date.now().toString(36)}`,
          title: `KYC Verification ${overallStatus}`,
          body:
            overallStatus === 'APPROVED'
              ? 'Your identity and liveness checks passed. Financial features are now unlocked.'
              : liveRes.reason ?? 'Please review your KYC status.',
          templateData: {
            status: overallStatus,
            nextStep:
              overallStatus === 'APPROVED'
                ? 'Provision your dedicated salary account from the dashboard.'
                : liveRes.reason ?? 'Check your verification status in settings.',
          },
        });
      }
    });

    this.notificationService.wakeOutbox();
    return this.getStatus(userId);
  }

  public async handleWebhook(providerKey: string, rawBody: Buffer, headers: Record<string, string | undefined>, payload: unknown) {
    const adapter = this.router.resolveByProvider(providerKey);
    if (!adapter || !adapter.verifyWebhookSignature(rawBody, headers)) {
      throw new DomainError('INVALID_WEBHOOK_SIGNATURE', 'Invalid KYC webhook signature', 401);
    }

    const evt = adapter.parseWebhook(payload);
    const [kyc] = await this.db
      .select()
      .from(kycVerifications)
      .where(eq(kycVerifications.providerReference, evt.providerReference))
      .limit(1);

    if (!kyc) return { ignored: true };

    const nextIdentity = evt.identityStatus ?? kyc.identityStatus;
    const nextLiveness = evt.livenessStatus ?? kyc.livenessStatus;
    const overallStatus = computeOverallKycStatus(nextIdentity, nextLiveness);
    const tier = overallStatus === 'APPROVED' ? 'TIER_1' : 'TIER_0';

    const [user] = await this.db.select().from(users).where(eq(users.id, kyc.userId)).limit(1);
    await this.db.transaction(async (tx) => {
      await tx
        .update(kycVerifications)
        .set({
          identityStatus: nextIdentity,
          livenessStatus: nextLiveness,
          status: overallStatus,
          tier,
          verifiedAt: overallStatus === 'APPROVED' ? new Date() : kyc.verifiedAt,
          updatedAt: new Date(),
        })
        .where(eq(kycVerifications.id, kyc.id));

      if (user) {
        await this.notificationService.enqueueInSavepoint(tx, {
          userId: user.id,
          toEmail: user.email,
          firstName: user.firstName,
          eventType: 'KYC_RESULT',
          dedupeKey: `kyc:wh:${evt.eventId}`,
          title: `KYC Verification ${overallStatus}`,
          body: evt.reason ?? `Your verification status is now ${overallStatus}.`,
          templateData: { status: overallStatus, nextStep: evt.reason ?? '' },
        });
      }
    });

    this.notificationService.wakeOutbox();
    return { processed: true };
  }
}
