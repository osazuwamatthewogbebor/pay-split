import { Router, type RequestHandler } from 'express';
import type { z } from 'zod';
import type { AdminService } from '../../application/admin.service.js';
import type { AuthService } from '../../application/auth.service.js';
import type { ReconciliationService } from '../../application/reconciliation.service.js';
import type { PermissionCode } from '../../domain/rbac.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.middleware.js';
import {
  adminPayInCreateSchema,
  adminPayInPreviewSchema,
  adminProfileUpdateSchema,
  adminReconcileSchema,
  adminSalaryTxQuerySchema,
  adminUsersQuerySchema,
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  paginationQuerySchema,
  resetPasswordSchema,
  uuidParamSchema,
} from '../schemas/api.schemas.js';
import { getAuth, getParam, okResponse } from '../types.js';

export function createAdminRouter(params: {
  authService: AuthService;
  adminService: AdminService;
  reconciliationService: ReconciliationService;
  requireAuth: RequestHandler;
  requireAdminPortal: RequestHandler;
  requirePermission: (code: PermissionCode) => RequestHandler;
  authLimiter: RequestHandler;
  adminPayInIdempotency: RequestHandler;
}): Router {
  const router = Router();
  const {
    authService,
    adminService,
    reconciliationService,
    requireAuth,
    requireAdminPortal,
    requirePermission,
    authLimiter,
    adminPayInIdempotency,
  } = params;

  router.post(
    '/admin/auth/login',
    authLimiter,
    validateBody(loginSchema),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof loginSchema>;
      const out = await authService.login({
        ...body,
        requiredPortal: 'ADMIN',
        userAgent: req.header('user-agent'),
        ipAddress: req.ip,
      });
      res.json(okResponse(out));
    }),
  );

  router.post(
    '/admin/auth/forgot-password',
    authLimiter,
    validateBody(forgotPasswordSchema),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof forgotPasswordSchema>;
      res.json(okResponse(await authService.forgotPassword(body.email, 'ADMIN')));
    }),
  );

  router.post(
    '/admin/auth/reset-password',
    authLimiter,
    validateBody(resetPasswordSchema),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof resetPasswordSchema>;
      res.json(okResponse(await authService.resetPassword(body)));
    }),
  );

  router.use('/admin', requireAuth, requireAdminPortal);

  router.get(
    '/admin/me',
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await adminService.getAdminProfile(auth.userId)));
    }),
  );

  router.patch(
    '/admin/me',
    requirePermission('admin:profile:update'),
    validateBody(adminProfileUpdateSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as z.infer<typeof adminProfileUpdateSchema>;
      res.json(okResponse(await adminService.updateAdminProfile(auth.userId, body)));
    }),
  );

  router.post(
    '/admin/me/change-password',
    requirePermission('admin:profile:update'),
    validateBody(changePasswordSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as z.infer<typeof changePasswordSchema>;
      res.json(
        okResponse(
          await authService.changePassword({
            userId: auth.userId,
            currentSessionId: auth.sessionId,
            currentPassword: body.currentPassword,
            newPassword: body.newPassword,
          }),
        ),
      );
    }),
  );

  router.get(
    '/admin/overview',
    requirePermission('admin:overview:read'),
    asyncHandler(async (_req, res) => {
      res.json(okResponse(await adminService.getOverview()));
    }),
  );

  router.get(
    '/admin/users',
    requirePermission('admin:users:read'),
    validateQuery(adminUsersQuerySchema),
    asyncHandler(async (req, res) => {
      const q = req.query as unknown as z.infer<typeof adminUsersQuerySchema>;
      res.json(okResponse(await adminService.listUsers(q)));
    }),
  );

  router.get(
    '/admin/users/:id',
    requirePermission('admin:users:read'),
    validateParams(uuidParamSchema),
    asyncHandler(async (req, res) => {
      res.json(okResponse(await adminService.getUserDetail(getParam(req, 'id'))));
    }),
  );

  router.get(
    '/admin/salary-transactions',
    requirePermission('admin:salary:read'),
    validateQuery(adminSalaryTxQuerySchema),
    asyncHandler(async (req, res) => {
      const q = req.query as unknown as z.infer<typeof adminSalaryTxQuerySchema>;
      res.json(okResponse(await adminService.listSalaryTransactions(q)));
    }),
  );

  router.post(
    '/admin/pay-ins/preview',
    requirePermission('admin:payin:create'),
    validateBody(adminPayInPreviewSchema),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof adminPayInPreviewSchema>;
      res.json(
        okResponse(
          await adminService.previewAdminPayIn(body.targetUserId, body.targetSalaryMinor),
        ),
      );
    }),
  );

  router.post(
    '/admin/pay-ins',
    requirePermission('admin:payin:create'),
    validateBody(adminPayInCreateSchema),
    adminPayInIdempotency,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as z.infer<typeof adminPayInCreateSchema>;
      const out = await adminService.initiateAdminPayIn({
        adminUserId: auth.userId,
        targetUserId: body.targetUserId,
        targetSalaryMinor: body.targetSalaryMinor,
        mode: body.mode,
      });
      res.status(201).json(okResponse(out));
    }),
  );

  router.post(
    '/admin/pay-ins/:reference/verify',
    requirePermission('admin:payin:create'),
    asyncHandler(async (req, res) => {
      res.json(
        okResponse(await adminService.verifyAdminPayIn(getParam(req, 'reference'))),
      );
    }),
  );

  router.get(
    '/admin/pay-ins',
    requirePermission('admin:salary:read'),
    validateQuery(paginationQuerySchema),
    asyncHandler(async (req, res) => {
      const q = req.query as unknown as z.infer<typeof paginationQuerySchema>;
      res.json(okResponse(await adminService.listAdminPayInRuns(q.page, q.limit)));
    }),
  );

  router.get(
    '/admin/pay-ins/:id',
    requirePermission('admin:salary:read'),
    validateParams(uuidParamSchema),
    asyncHandler(async (req, res) => {
      res.json(okResponse(await adminService.getAdminPayInRunDetail(getParam(req, 'id'))));
    }),
  );

  router.post(
    '/admin/reconciliation/run',
    requirePermission('admin:reconciliation:run'),
    validateBody(adminReconcileSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as z.infer<typeof adminReconcileSchema>;
      const to = body.to ?? new Date();
      const from = body.from ?? new Date(to.getTime() - 30 * 86_400_000);
      res.json(
        okResponse(
          await reconciliationService.runReconciliation({
            triggeredByUserId: auth.userId,
            from,
            to,
          }),
        ),
      );
    }),
  );

  router.get(
    '/admin/reconciliation',
    requirePermission('admin:reconciliation:run'),
    asyncHandler(async (_req, res) => {
      res.json(okResponse(await reconciliationService.listRuns()));
    }),
  );

  router.get(
    '/admin/audit-logs',
    requirePermission('admin:audit:read'),
    validateQuery(paginationQuerySchema),
    asyncHandler(async (req, res) => {
      const q = req.query as unknown as z.infer<typeof paginationQuerySchema>;
      res.json(okResponse(await adminService.listAuditLogs(q)));
    }),
  );

  router.get(
    '/admin/metrics',
    requirePermission('admin:overview:read'),
    asyncHandler(async (_req, res) => {
      res.json(okResponse(await adminService.getSystemMetrics()));
    }),
  );

  return router;
}
