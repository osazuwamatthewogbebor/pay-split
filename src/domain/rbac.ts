export type RoleCode = 'CUSTOMER' | 'SUPPORT_ADMIN' | 'SUPER_ADMIN';

export type PortalType = 'CUSTOMER' | 'ADMIN';

export type PermissionCode =
  | 'customer:self:read'
  | 'customer:self:manage'
  | 'customer:financial:execute'
  | 'admin:overview:read'
  | 'admin:users:read'
  | 'admin:salary:read'
  | 'admin:audit:read'
  | 'admin:profile:update'
  | 'admin:payin:create'
  | 'admin:reconciliation:run'
  | 'admin:outbox:manage';

export const ROLE_PORTAL: Readonly<Record<RoleCode, PortalType>> = {
  CUSTOMER: 'CUSTOMER',
  SUPPORT_ADMIN: 'ADMIN',
  SUPER_ADMIN: 'ADMIN',
};

export const ROLE_PERMISSIONS: Readonly<Record<RoleCode, readonly PermissionCode[]>> = {
  CUSTOMER: ['customer:self:read', 'customer:self:manage', 'customer:financial:execute'],
  SUPPORT_ADMIN: [
    'admin:overview:read',
    'admin:users:read',
    'admin:salary:read',
    'admin:audit:read',
    'admin:profile:update',
  ],
  SUPER_ADMIN: [
    'admin:overview:read',
    'admin:users:read',
    'admin:salary:read',
    'admin:audit:read',
    'admin:profile:update',
    'admin:payin:create',
    'admin:reconciliation:run',
    'admin:outbox:manage',
  ],
};

export interface UserAuthz {
  role: RoleCode;
  portal: PortalType;
  permissions: ReadonlySet<PermissionCode>;
}

/**
 * Authorization boundary seam (Option A -> Option B switchable):
 * routes & services depend only on `portal` and `permissions`.
 */
export function resolveUserAuthz(role: RoleCode): UserAuthz {
  return {
    role,
    portal: ROLE_PORTAL[role],
    permissions: new Set(ROLE_PERMISSIONS[role]),
  };
}
