import { Router, type RequestHandler } from 'express';
import type { AuthService } from '../../application/auth.service.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { validateBody, validateParams } from '../middleware/validate.middleware.js';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  refreshSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  uuidParamSchema,
  verifyEmailSchema,
} from '../schemas/api.schemas.js';
import { getAuth, getParam, okResponse } from '../types.js';

export function createAuthRouter(params: {
  authService: AuthService;
  requireAuth: RequestHandler;
  authLimiter: RequestHandler;
}): Router {
  const router = Router();
  const { authService, requireAuth, authLimiter } = params;

  router.post(
    '/auth/register',
    authLimiter,
    validateBody(registerSchema),
    asyncHandler(async (req, res) => {
      const body = req.body as {
        firstName: string;
        lastName: string;
        email: string;
        password: string;
      };
      const out = await authService.register(body);
      res.status(201).json(okResponse(out));
    }),
  );

  router.post(
    '/auth/verify-email',
    authLimiter,
    validateBody(verifyEmailSchema),
    asyncHandler(async (req, res) => {
      const body = req.body as { email: string; code: string };
      res.json(okResponse(await authService.verifyEmail(body)));
    }),
  );

  router.post(
    '/auth/resend-verification',
    authLimiter,
    validateBody(resendVerificationSchema),
    asyncHandler(async (req, res) => {
      const body = req.body as { email: string };
      res.json(okResponse(await authService.resendVerification(body.email)));
    }),
  );

  router.post(
    '/auth/login',
    authLimiter,
    validateBody(loginSchema),
    asyncHandler(async (req, res) => {
      const body = req.body as { email: string; password: string; deviceLabel?: string };
      const out = await authService.login({
        ...body,
        requiredPortal: 'CUSTOMER',
        userAgent: req.header('user-agent'),
        ipAddress: req.ip,
      });
      res.json(okResponse(out));
    }),
  );

  router.post(
    '/auth/refresh',
    authLimiter,
    validateBody(refreshSchema),
    asyncHandler(async (req, res) => {
      const body = req.body as { refreshToken: string };
      res.json(okResponse(await authService.refresh(body.refreshToken)));
    }),
  );

  router.post(
    '/auth/logout',
    requireAuth,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      await authService.logout(auth.userId, auth.sessionId);
      res.json(okResponse({ loggedOut: true }));
    }),
  );

  router.post(
    '/auth/logout-all',
    requireAuth,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      await authService.logoutAll(auth.userId);
      res.json(okResponse({ loggedOutAll: true }));
    }),
  );

  router.post(
    '/auth/forgot-password',
    authLimiter,
    validateBody(forgotPasswordSchema),
    asyncHandler(async (req, res) => {
      const body = req.body as { email: string };
      res.json(okResponse(await authService.forgotPassword(body.email, 'CUSTOMER')));
    }),
  );

  router.post(
    '/auth/reset-password',
    authLimiter,
    validateBody(resetPasswordSchema),
    asyncHandler(async (req, res) => {
      const body = req.body as { email: string; code: string; newPassword: string };
      res.json(okResponse(await authService.resetPassword(body)));
    }),
  );

  router.post(
    '/auth/change-password',
    requireAuth,
    validateBody(changePasswordSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as { currentPassword: string; newPassword: string };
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
    '/auth/sessions',
    requireAuth,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await authService.listSessions(auth.userId, auth.sessionId)));
    }),
  );

  router.delete(
    '/auth/sessions/:id',
    requireAuth,
    validateParams(uuidParamSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const revoked = await authService.revokeSession(auth.userId, getParam(req, 'id'));
      res.json(okResponse({ revoked }));
    }),
  );

  return router;
}
