import { Router, type RequestHandler } from 'express';
import type { z } from 'zod';
import type { MeService } from '../../application/me.service.js';
import type { NotificationService } from '../../application/notification.service.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { validateBody } from '../middleware/validate.middleware.js';
import {
  closeAccountSchema,
  updateNotificationPrefsSchema,
  updateProfileSchema,
  updateSalaryScheduleSchema,
} from '../schemas/api.schemas.js';
import { getAuth, okResponse } from '../types.js';

export function createMeRouter(params: {
  meService: MeService;
  notificationService: NotificationService;
  requireAuth: RequestHandler;
  requireEmailVerified: RequestHandler;
}): Router {
  const router = Router();
  const { meService, notificationService, requireAuth, requireEmailVerified } = params;

  router.get(
    '/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await meService.getBootstrap(auth.userId)));
    }),
  );

  router.patch(
    '/me/profile',
    requireAuth,
    requireEmailVerified,
    validateBody(updateProfileSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as z.infer<typeof updateProfileSchema>;
      res.json(okResponse(await meService.updateProfile(auth.userId, body)));
    }),
  );

  router.patch(
    '/me/salary-schedule',
    requireAuth,
    requireEmailVerified,
    validateBody(updateSalaryScheduleSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as z.infer<typeof updateSalaryScheduleSchema>;
      res.json(okResponse(await meService.updateSalarySchedule(auth.userId, body)));
    }),
  );

  router.get(
    '/me/notification-preferences',
    requireAuth,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await notificationService.getPreferencesView(auth.userId)));
    }),
  );

  router.patch(
    '/me/notification-preferences',
    requireAuth,
    validateBody(updateNotificationPrefsSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as z.infer<typeof updateNotificationPrefsSchema>;
      res.json(okResponse(await notificationService.updatePreferences(auth.userId, body)));
    }),
  );

  router.get(
    '/me/export',
    requireAuth,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await meService.exportUserData(auth.userId)));
    }),
  );

  router.post(
    '/me/close',
    requireAuth,
    validateBody(closeAccountSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as { currentPassword: string };
      res.json(okResponse(await meService.closeAccount(auth.userId, body.currentPassword)));
    }),
  );

  return router;
}
