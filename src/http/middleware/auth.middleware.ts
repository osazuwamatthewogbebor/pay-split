import { jwtVerify } from 'jose';
import { and, eq, isNull } from 'drizzle-orm';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AppDatabase } from '../../adapters/db/index.js';
import { kycVerifications, sessions, users } from '../../adapters/db/schema/index.js';
import { getRequestContext } from '../../config/request-context.js';
import { DomainError } from '../../domain/errors.js';
import { resolveUserAuthz, type PermissionCode, type PortalType } from '../../domain/rbac.js';
import type { AppRequest } from '../types.js';

export function createAuthMiddleware(db: AppDatabase, jwtSecret: string) {
  const secretKey = new TextEncoder().encode(jwtSecret);

  const requireAuth: RequestHandler = (req, _res, next) => {
    void (async () => {
      const header = req.header('authorization');
      if (!header || !header.startsWith('Bearer ')) {
        next(new DomainError('UNAUTHORIZED', 'Missing or invalid Authorization header', 401));
        return;
      }

      const token = header.slice('Bearer '.length).trim();
      try {
        const { payload } = await jwtVerify(token, secretKey);
        const userId = payload.sub;
        const sessionId = typeof payload['sid'] === 'string' ? payload['sid'] : undefined;

        if (!userId || !sessionId) {
          next(new DomainError('UNAUTHORIZED', 'Malformed access token', 401));
          return;
        }

        const [row] = await db
          .select({
            userId: users.id,
            role: users.role,
            emailVerifiedAt: users.emailVerifiedAt,
            closedAt: users.closedAt,
            sessionRevokedAt: sessions.revokedAt,
            sessionExpiresAt: sessions.expiresAt,
          })
          .from(users)
          .innerJoin(sessions, eq(sessions.userId, users.id))
          .where(and(eq(users.id, userId), eq(sessions.id, sessionId)))
          .limit(1);

        if (
          !row ||
          row.closedAt !== null ||
          row.sessionRevokedAt !== null ||
          row.sessionExpiresAt.getTime() <= Date.now()
        ) {
          next(new DomainError('UNAUTHORIZED', 'Session expired or revoked', 401));
          return;
        }

        const authz = resolveUserAuthz(row.role);
        const appReq = req as AppRequest;
        appReq.auth = {
          userId: row.userId,
          sessionId,
          role: authz.role,
          portal: authz.portal,
          permissions: authz.permissions,
          emailVerified: row.emailVerifiedAt !== null,
        };

        const ctx = getRequestContext();
        if (ctx) ctx.userId = row.userId;

        next();
      } catch {
        next(new DomainError('TOKEN_EXPIRED', 'Access token is invalid or expired', 401));
      }
    })().catch(next);
  };

  const requirePortal = (portal: PortalType) => {
    return (req: Request, _res: Response, next: NextFunction): void => {
      const auth = (req as AppRequest).auth;
      if (!auth) {
        next(new DomainError('UNAUTHORIZED', 'Authentication required', 401));
        return;
      }
      if (auth.portal !== portal) {
        next(
          new DomainError('FORBIDDEN', `Access restricted to ${portal} portal accounts`, 403),
        );
        return;
      }
      next();
    };
  };

  const requirePermission = (permission: PermissionCode) => {
    return (req: Request, _res: Response, next: NextFunction): void => {
      const auth = (req as AppRequest).auth;
      if (!auth) {
        next(new DomainError('UNAUTHORIZED', 'Authentication required', 401));
        return;
      }
      if (!auth.permissions.has(permission)) {
        next(
          new DomainError('FORBIDDEN', `Missing required permission: ${permission}`, 403),
        );
        return;
      }
      next();
    };
  };

  const requireEmailVerified = (req: Request, _res: Response, next: NextFunction): void => {
    const auth = (req as AppRequest).auth;
    if (!auth) {
      next(new DomainError('UNAUTHORIZED', 'Authentication required', 401));
      return;
    }
    if (!auth.emailVerified) {
      next(
        new DomainError(
          'EMAIL_NOT_VERIFIED',
          'Please verify your email address before continuing.',
          403,
        ),
      );
      return;
    }
    next();
  };

  const requireKycApproved: RequestHandler = (req, _res, next) => {
    void (async () => {
      const auth = (req as AppRequest).auth;
      if (!auth) {
        next(new DomainError('UNAUTHORIZED', 'Authentication required', 401));
        return;
      }
      if (!auth.emailVerified) {
        next(new DomainError('EMAIL_NOT_VERIFIED', 'Verify your email address first.', 403));
        return;
      }

      const [kyc] = await db
        .select({ status: kycVerifications.status })
        .from(kycVerifications)
        .innerJoin(users, eq(kycVerifications.userId, users.id))
        .where(and(eq(kycVerifications.userId, auth.userId), isNull(users.closedAt)))
        .limit(1);

      if (!kyc || kyc.status !== 'APPROVED') {
        next(
          new DomainError(
            'KYC_REQUIRED',
            `Financial action blocked until KYC is APPROVED (current status: ${kyc?.status ?? 'NOT_STARTED'}).`,
            403,
            { currentKycStatus: kyc?.status ?? 'NOT_STARTED' },
          ),
        );
        return;
      }
      next();
    })().catch(next);
  };

  return {
    requireAuth,
    requirePortal,
    requirePermission,
    requireEmailVerified,
    requireKycApproved,
  };
}
