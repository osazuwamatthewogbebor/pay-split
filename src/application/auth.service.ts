import crypto from 'node:crypto';
import { SignJWT } from 'jose';
import { and, desc, eq, isNull, lt, ne } from 'drizzle-orm';
import type { AppDatabase, DbTx } from '../adapters/db/index.js';
import {
  authTokens,
  kycVerifications,
  salaryAccounts,
  sessions,
  users,
} from '../adapters/db/schema/index.js';
import {
  generateOpaqueToken,
  generateSixDigitOtp,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../config/crypto.js';
import { DomainError } from '../domain/errors.js';
import { resolveUserAuthz, type PortalType } from '../domain/rbac.js';
import type { AuditService } from './audit.service.js';
import type { LedgerService } from './ledger.service.js';
import type { NotificationService } from './notification.service.js';

export interface AuthConfig {
  jwtAccessSecret: string;
  jwtAccessTtlMinutes: number;
  refreshTokenTtlDays: number;
}

export interface AuthTokensResponse {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  sessionId: string;
  user: {
    id: string;
    displayId: string;
    firstName: string;
    lastName: string;
    email: string;
    role: string;
    emailVerified: boolean;
    countryCode: string | null;
    currency: string;
  };
}

export class AuthService {
  private readonly jwtKey: Uint8Array;

  constructor(
    private readonly db: AppDatabase,
    private readonly cfg: AuthConfig,
    private readonly ledgerService: LedgerService,
    private readonly notificationService: NotificationService,
    private readonly auditService: AuditService,
  ) {
    this.jwtKey = new TextEncoder().encode(cfg.jwtAccessSecret);
  }

  public async register(input: {
    firstName: string;
    lastName: string;
    email: string;
    password: string;
  }): Promise<{ userId: string; email: string; message: string }> {
    const email = input.email.trim().toLowerCase();
    const [existing] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existing) {
      throw new DomainError(
        'CONFLICT',
        'An account with this email address already exists',
        409,
      );
    }

    const passwordHash = await hashPassword(input.password);
    const otp = generateSixDigitOtp();
    const otpHash = sha256Hex(`EMAIL_VERIFY:${email}:${otp}`);
    const displayId = `USR${String(crypto.randomInt(1_000_000, 9_999_999))}`;

    const userId = await this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({
          displayId,
          firstName: input.firstName.trim(),
          lastName: input.lastName.trim(),
          email,
          passwordHash,
          role: 'CUSTOMER',
          currency: 'NGN',
        })
        .returning({ id: users.id });

      if (!created) {
        throw new DomainError('INTERNAL_ERROR', 'Failed to create user', 500);
      }

      await tx.insert(kycVerifications).values({
        userId: created.id,
        countryCode: 'NG',
        provider: 'dojah',
      });

      await tx.insert(salaryAccounts).values({
        userId: created.id,
        currency: 'NGN',
        provider: 'paystack',
      });

      await this.ledgerService.getOrCreateUserSalaryAccountInTx(tx, created.id, 'NGN');

      await tx.insert(authTokens).values({
        userId: created.id,
        purpose: 'EMAIL_VERIFY',
        tokenHash: otpHash,
        expiresAt: new Date(Date.now() + 15 * 60_000),
      });

      await this.auditService.logInTx(tx, {
        actorUserId: created.id,
        actorRole: 'CUSTOMER',
        action: 'AUTH_REGISTER',
        resourceType: 'user',
        resourceId: created.id,
      });

      await this.notificationService.enqueueInSavepoint(tx, {
        userId: created.id,
        toEmail: email,
        firstName: input.firstName.trim(),
        eventType: 'WELCOME_VERIFY_EMAIL',
        dedupeKey: `verify:${created.id}:${otpHash.slice(0, 12)}`,
        title: 'Verify your PaySplit email',
        body: 'Enter the 6-digit verification code sent to your email.',
        templateData: { otp, expiresMinutes: 15 },
      });

      return created.id;
    });

    this.notificationService.wakeOutbox();
    return {
      userId,
      email,
      message: 'Registration successful. Please verify your email using the 6-digit code sent to you.',
    };
  }

  public async verifyEmail(input: { email: string; code: string }): Promise<{ verified: true }> {
    const email = input.email.trim().toLowerCase();
    const tokenHash = sha256Hex(`EMAIL_VERIFY:${email}:${input.code.trim()}`);

    await this.db.transaction(async (tx) => {
      const [user] = await tx
        .select({ id: users.id, emailVerifiedAt: users.emailVerifiedAt })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (!user) {
        throw new DomainError('VALIDATION_ERROR', 'Invalid or expired verification code', 400);
      }
      if (user.emailVerifiedAt) {
        return;
      }

      const [tok] = await tx
        .select()
        .from(authTokens)
        .where(
          and(
            eq(authTokens.userId, user.id),
            eq(authTokens.purpose, 'EMAIL_VERIFY'),
            eq(authTokens.tokenHash, tokenHash),
            isNull(authTokens.consumedAt),
          ),
        )
        .limit(1);

      if (!tok || tok.expiresAt.getTime() < Date.now()) {
        throw new DomainError('VALIDATION_ERROR', 'Invalid or expired verification code', 400);
      }

      const now = new Date();
      await tx.update(authTokens).set({ consumedAt: now }).where(eq(authTokens.id, tok.id));
      await tx
        .update(users)
        .set({ emailVerifiedAt: now, updatedAt: now })
        .where(eq(users.id, user.id));

      await this.auditService.logInTx(tx, {
        actorUserId: user.id,
        actorRole: 'CUSTOMER',
        action: 'AUTH_EMAIL_VERIFIED',
        resourceType: 'user',
        resourceId: user.id,
      });
    });

    return { verified: true };
  }

  public async resendVerification(emailInput: string): Promise<{ message: string }> {
    const email = emailInput.trim().toLowerCase();
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user || user.emailVerifiedAt) {
      return { message: 'If the account exists and is unverified, a verification code has been sent.' };
    }

    const otp = generateSixDigitOtp();
    const otpHash = sha256Hex(`EMAIL_VERIFY:${email}:${otp}`);

    await this.db.transaction(async (tx) => {
      await tx
        .update(authTokens)
        .set({ consumedAt: new Date() })
        .where(
          and(
            eq(authTokens.userId, user.id),
            eq(authTokens.purpose, 'EMAIL_VERIFY'),
            isNull(authTokens.consumedAt),
          ),
        );

      await tx.insert(authTokens).values({
        userId: user.id,
        purpose: 'EMAIL_VERIFY',
        tokenHash: otpHash,
        expiresAt: new Date(Date.now() + 15 * 60_000),
      });

      await this.notificationService.enqueueInSavepoint(tx, {
        userId: user.id,
        toEmail: email,
        firstName: user.firstName,
        eventType: 'WELCOME_VERIFY_EMAIL',
        dedupeKey: `verify:${user.id}:${otpHash.slice(0, 12)}`,
        title: 'Verify your PaySplit email',
        body: 'Enter the 6-digit verification code sent to your email.',
        templateData: { otp, expiresMinutes: 15 },
      });
    });

    this.notificationService.wakeOutbox();
    return { message: 'If the account exists and is unverified, a verification code has been sent.' };
  }

  public async login(input: {
    email: string;
    password: string;
    requiredPortal: PortalType;
    deviceLabel?: string;
    userAgent?: string;
    ipAddress?: string;
  }): Promise<AuthTokensResponse> {
    const email = input.email.trim().toLowerCase();
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user || user.closedAt) {
      throw new DomainError('UNAUTHORIZED', 'Invalid email or password', 401);
    }

    const ok = await verifyPassword(input.password, user.passwordHash);
    if (!ok) {
      throw new DomainError('UNAUTHORIZED', 'Invalid email or password', 401);
    }

    const authz = resolveUserAuthz(user.role);
    if (authz.portal !== input.requiredPortal) {
      throw new DomainError(
        'FORBIDDEN',
        `Account is not authorized for the ${input.requiredPortal} portal`,
        403,
      );
    }

    const rawRefresh = generateOpaqueToken(32);
    const refreshHash = sha256Hex(rawRefresh);
    const sessionId = crypto.randomUUID();
    const tokenFamilyId = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.cfg.refreshTokenTtlDays * 86_400_000);

    await this.db.transaction(async (tx) => {
      await tx.insert(sessions).values({
        id: sessionId,
        userId: user.id,
        tokenFamilyId,
        refreshTokenHash: refreshHash,
        deviceLabel: input.deviceLabel ?? null,
        userAgent: input.userAgent ?? null,
        ipAddress: input.ipAddress ?? null,
        expiresAt,
      });

      await this.auditService.logInTx(tx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'AUTH_LOGIN',
        resourceType: 'session',
        resourceId: sessionId,
      });

      await this.notificationService.enqueueInSavepoint(tx, {
        userId: user.id,
        toEmail: user.email,
        firstName: user.firstName,
        eventType: 'NEW_LOGIN_SECURITY_ALERT',
        dedupeKey: `login:${sessionId}`,
        title: 'New sign-in detected',
        body: `Signed in from ${input.deviceLabel ?? 'Web/Mobile client'}`,
        templateData: {
          deviceLabel: input.deviceLabel ?? 'Web/Mobile client',
          ipAddress: input.ipAddress ?? 'Unknown',
          loginAtIso: now.toISOString(),
        },
      });
    });

    this.notificationService.wakeOutbox();
    const accessToken = await this.signAccessToken({
      userId: user.id,
      sessionId,
      role: user.role,
    });

    return {
      accessToken,
      refreshToken: rawRefresh,
      expiresInSeconds: this.cfg.jwtAccessTtlMinutes * 60,
      sessionId,
      user: {
        id: user.id,
        displayId: user.displayId,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        role: user.role,
        emailVerified: user.emailVerifiedAt !== null,
        countryCode: user.countryCode,
        currency: user.currency,
      },
    };
  }

  public async refresh(refreshTokenInput: string): Promise<AuthTokensResponse> {
    const incomingHash = sha256Hex(refreshTokenInput.trim());

    const result = await this.db.transaction(async (tx) => {
      const [session] = await tx
        .select()
        .from(sessions)
        .where(eq(sessions.refreshTokenHash, incomingHash))
        .for('update')
        .limit(1);

      if (!session) {
        throw new DomainError('UNAUTHORIZED', 'Invalid refresh token', 401);
      }

      if (session.revokedAt) {
        // Reuse detection: revoke all sessions in this family
        await tx
          .update(sessions)
          .set({ revokedAt: new Date() })
          .where(and(eq(sessions.tokenFamilyId, session.tokenFamilyId), isNull(sessions.revokedAt)));
        throw new DomainError(
          'UNAUTHORIZED',
          'Refresh token reuse detected; session family revoked',
          401,
        );
      }

      if (session.expiresAt.getTime() <= Date.now()) {
        throw new DomainError('TOKEN_EXPIRED', 'Refresh token has expired', 401);
      }

      const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.id, session.userId))
        .limit(1);
      if (!user || user.closedAt) {
        throw new DomainError('UNAUTHORIZED', 'Account unavailable', 401);
      }

      const newRefresh = generateOpaqueToken(32);
      const newHash = sha256Hex(newRefresh);
      const now = new Date();
      const newExpiresAt = new Date(now.getTime() + this.cfg.refreshTokenTtlDays * 86_400_000);

      // Rotate: mark old session revoked and issue new row in same family
      const newSessionId = crypto.randomUUID();
      await tx.update(sessions).set({ revokedAt: now, lastUsedAt: now }).where(eq(sessions.id, session.id));
      await tx.insert(sessions).values({
        id: newSessionId,
        userId: user.id,
        tokenFamilyId: session.tokenFamilyId,
        refreshTokenHash: newHash,
        deviceLabel: session.deviceLabel,
        userAgent: session.userAgent,
        ipAddress: session.ipAddress,
        expiresAt: newExpiresAt,
      });

      return { user, newSessionId, newRefresh };
    });

    const accessToken = await this.signAccessToken({
      userId: result.user.id,
      sessionId: result.newSessionId,
      role: result.user.role,
    });

    return {
      accessToken,
      refreshToken: result.newRefresh,
      expiresInSeconds: this.cfg.jwtAccessTtlMinutes * 60,
      sessionId: result.newSessionId,
      user: {
        id: result.user.id,
        displayId: result.user.displayId,
        firstName: result.user.firstName,
        lastName: result.user.lastName,
        email: result.user.email,
        role: result.user.role,
        emailVerified: result.user.emailVerifiedAt !== null,
        countryCode: result.user.countryCode,
        currency: result.user.currency,
      },
    };
  }

  public async logout(userId: string, sessionId: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  }

  public async logoutAll(userId: string): Promise<void> {
    await this.revokeAllSessionsInTx(this.db, userId);
  }

  public async listSessions(userId: string, currentSessionId: string) {
    const rows = await this.db
      .select({
        id: sessions.id,
        deviceLabel: sessions.deviceLabel,
        ipAddress: sessions.ipAddress,
        lastUsedAt: sessions.lastUsedAt,
        expiresAt: sessions.expiresAt,
        createdAt: sessions.createdAt,
      })
      .from(sessions)
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      .orderBy(desc(sessions.lastUsedAt));

    return rows.map((r) => ({ ...r, isCurrent: r.id === currentSessionId }));
  }

  public async revokeSession(userId: string, sessionId: string): Promise<boolean> {
    const updated = await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    return updated.length > 0;
  }

  public async forgotPassword(emailInput: string, portal?: PortalType): Promise<{ message: string }> {
    const email = emailInput.trim().toLowerCase();
    const [user] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);

    if (!user || user.closedAt || (portal && resolveUserAuthz(user.role).portal !== portal)) {
      return { message: 'If an account matches that email, a password reset code has been sent.' };
    }

    const otp = generateSixDigitOtp();
    const tokenHash = sha256Hex(`PASSWORD_RESET:${email}:${otp}`);

    await this.db.transaction(async (tx) => {
      await tx
        .update(authTokens)
        .set({ consumedAt: new Date() })
        .where(
          and(
            eq(authTokens.userId, user.id),
            eq(authTokens.purpose, 'PASSWORD_RESET'),
            isNull(authTokens.consumedAt),
          ),
        );

      await tx.insert(authTokens).values({
        userId: user.id,
        purpose: 'PASSWORD_RESET',
        tokenHash,
        expiresAt: new Date(Date.now() + 15 * 60_000),
      });

      await this.notificationService.enqueueInSavepoint(tx, {
        userId: user.id,
        toEmail: user.email,
        firstName: user.firstName,
        eventType: 'PASSWORD_RESET',
        dedupeKey: `pwreset:${user.id}:${tokenHash.slice(0, 12)}`,
        title: 'Reset your PaySplit password',
        body: 'Use the 6-digit code sent to your email to reset your password.',
        templateData: { otp, expiresMinutes: 15 },
      });
    });

    this.notificationService.wakeOutbox();
    return { message: 'If an account matches that email, a password reset code has been sent.' };
  }

  public async resetPassword(input: {
    email: string;
    code: string;
    newPassword: string;
  }): Promise<{ reset: true }> {
    const email = input.email.trim().toLowerCase();
    const tokenHash = sha256Hex(`PASSWORD_RESET:${email}:${input.code.trim()}`);
    const newHash = await hashPassword(input.newPassword);

    await this.db.transaction(async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.email, email)).limit(1);
      if (!user) {
        throw new DomainError('VALIDATION_ERROR', 'Invalid or expired reset code', 400);
      }

      const [tok] = await tx
        .select()
        .from(authTokens)
        .where(
          and(
            eq(authTokens.userId, user.id),
            eq(authTokens.purpose, 'PASSWORD_RESET'),
            eq(authTokens.tokenHash, tokenHash),
            isNull(authTokens.consumedAt),
          ),
        )
        .limit(1);

      if (!tok || tok.expiresAt.getTime() < Date.now()) {
        throw new DomainError('VALIDATION_ERROR', 'Invalid or expired reset code', 400);
      }

      const now = new Date();
      await tx.update(authTokens).set({ consumedAt: now }).where(eq(authTokens.id, tok.id));
      await tx
        .update(users)
        .set({ passwordHash: newHash, updatedAt: now })
        .where(eq(users.id, user.id));
      await this.revokeAllSessionsInTx(tx, user.id);

      await this.auditService.logInTx(tx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'AUTH_PASSWORD_RESET',
        resourceType: 'user',
        resourceId: user.id,
      });

      await this.notificationService.enqueueInSavepoint(tx, {
        userId: user.id,
        toEmail: user.email,
        firstName: user.firstName,
        eventType: 'PASSWORD_CHANGED',
        dedupeKey: `pwchanged:${user.id}:${String(now.getTime())}`,
        title: 'Password changed',
        body: 'Your password was reset and all sessions were signed out.',
        templateData: {},
      });
    });

    this.notificationService.wakeOutbox();
    return { reset: true };
  }

  public async changePassword(input: {
    userId: string;
    currentSessionId: string;
    currentPassword: string;
    newPassword: string;
  }): Promise<{ changed: true }> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, input.userId))
      .limit(1);

    if (!user) throw new DomainError('NOT_FOUND', 'User not found', 404);
    const valid = await verifyPassword(input.currentPassword, user.passwordHash);
    if (!valid) {
      throw new DomainError('UNAUTHORIZED', 'Current password is incorrect', 401);
    }

    const newHash = await hashPassword(input.newPassword);
    const now = new Date();

    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ passwordHash: newHash, updatedAt: now })
        .where(eq(users.id, user.id));
      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(
          and(
            eq(sessions.userId, user.id),
            ne(sessions.id, input.currentSessionId),
            isNull(sessions.revokedAt),
          ),
        );

      await this.auditService.logInTx(tx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'AUTH_PASSWORD_CHANGED',
        resourceType: 'user',
        resourceId: user.id,
      });

      await this.notificationService.enqueueInSavepoint(tx, {
        userId: user.id,
        toEmail: user.email,
        firstName: user.firstName,
        eventType: 'PASSWORD_CHANGED',
        dedupeKey: `pwchanged:${user.id}:${String(now.getTime())}`,
        title: 'Password changed',
        body: 'Your password was updated and other sessions were signed out.',
        templateData: {},
      });
    });

    this.notificationService.wakeOutbox();
    return { changed: true };
  }

  public async cleanupStaleRecords(): Promise<void> {
    const sessionCutoff = new Date(Date.now() - 30 * 86_400_000);
    const tokenCutoff = new Date(Date.now() - 7 * 86_400_000);
    await Promise.all([
      this.db.delete(sessions).where(lt(sessions.expiresAt, sessionCutoff)),
      this.db.delete(authTokens).where(lt(authTokens.expiresAt, tokenCutoff)),
    ]);
  }

  private async revokeAllSessionsInTx(dbOrTx: AppDatabase | DbTx, userId: string): Promise<void> {
    await dbOrTx
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  }

  private async signAccessToken(payload: {
    userId: string;
    sessionId: string;
    role: string;
  }): Promise<string> {
    return new SignJWT({ sid: payload.sessionId, role: payload.role })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(payload.userId)
      .setIssuedAt()
      .setExpirationTime(`${String(this.cfg.jwtAccessTtlMinutes)}m`)
      .sign(this.jwtKey);
  }
}
