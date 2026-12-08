import type { Request } from 'express';
import { DomainError } from '../domain/errors.js';
import type { PermissionCode, PortalType, RoleCode } from '../domain/rbac.js';

export interface AuthContext {
  userId: string;
  sessionId: string;
  role: RoleCode;
  portal: PortalType;
  permissions: ReadonlySet<PermissionCode>;
  emailVerified: boolean;
}

export interface AppRequest extends Request {
  requestId?: string;
  rawBody?: Buffer;
  auth?: AuthContext;
}

export function getAuth(req: Request): AuthContext {
  const auth = (req as AppRequest).auth;
  if (!auth) {
    throw new DomainError('UNAUTHORIZED', 'Authentication required', 401);
  }
  return auth;
}

export function getParam(req: Request, key: string): string {
  const val = req.params[key];
  if (!val) {
    throw new DomainError('VALIDATION_ERROR', `Missing route parameter: ${key}`, 400);
  }
  return val;
}

export function okResponse<T>(data: T, meta?: Record<string, unknown>) {
  return {
    success: true as const,
    data,
    ...(meta ? { meta } : {}),
  };
}
