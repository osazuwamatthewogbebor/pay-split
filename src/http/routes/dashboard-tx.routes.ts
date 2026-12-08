import { Router, type RequestHandler } from 'express';
import type { z } from 'zod';
import type { DashboardService } from '../../application/dashboard.service.js';
import type { NotificationService } from '../../application/notification.service.js';
import type { TransactionService } from '../../application/transaction.service.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { validateParams, validateQuery } from '../middleware/validate.middleware.js';
import {
  dashboardQuerySchema,
  listTransactionsQuerySchema,
  notificationsQuerySchema,
  receiptQuerySchema,
  statementQuerySchema,
  uuidParamSchema,
} from '../schemas/api.schemas.js';
import { getAuth, getParam, okResponse } from '../types.js';

export function createDashboardAndTxRouter(params: {
  dashboardService: DashboardService;
  transactionService: TransactionService;
  notificationService: NotificationService;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const { dashboardService, transactionService, notificationService, requireAuth } = params;

  router.get(
    '/dashboard',
    requireAuth,
    validateQuery(dashboardQuerySchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const q = req.query as unknown as z.infer<typeof dashboardQuerySchema>;
      res.json(okResponse(await dashboardService.getDashboard(auth.userId, q.period)));
    }),
  );

  router.get(
    '/analytics',
    requireAuth,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await dashboardService.getAnalytics(auth.userId)));
    }),
  );

  router.get(
    '/transactions',
    requireAuth,
    validateQuery(listTransactionsQuerySchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const q = req.query as unknown as z.infer<typeof listTransactionsQuerySchema>;
      res.json(okResponse(await transactionService.listTransactions(auth.userId, q)));
    }),
  );

  router.get(
    '/transactions/:id',
    requireAuth,
    validateParams(uuidParamSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(
        okResponse(await transactionService.getTransactionDetail(auth.userId, getParam(req, 'id'))),
      );
    }),
  );

  router.get(
    '/transactions/:id/receipt',
    requireAuth,
    validateParams(uuidParamSchema),
    validateQuery(receiptQuerySchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const q = req.query as unknown as z.infer<typeof receiptQuerySchema>;
      const result = await transactionService.getReceipt(
        auth.userId,
        getParam(req, 'id'),
        q.format,
      );
      if (result.kind === 'json') {
        res.json(okResponse(result.receipt));
        return;
      }
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      res.send(result.buffer);
    }),
  );

  router.get(
    '/statements',
    requireAuth,
    validateQuery(statementQuerySchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const q = req.query as unknown as z.infer<typeof statementQuerySchema>;
      const doc = await transactionService.exportStatement(auth.userId, q);
      res.setHeader('Content-Type', doc.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${doc.filename}"`);
      res.send(doc.buffer);
    }),
  );

  router.get(
    '/notifications',
    requireAuth,
    validateQuery(notificationsQuerySchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const q = req.query as unknown as z.infer<typeof notificationsQuerySchema>;
      res.json(okResponse(await notificationService.listNotifications(auth.userId, q)));
    }),
  );

  router.patch(
    '/notifications/:id/read',
    requireAuth,
    validateParams(uuidParamSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const read = await notificationService.markRead(auth.userId, getParam(req, 'id'));
      res.json(okResponse({ read }));
    }),
  );

  router.post(
    '/notifications/read-all',
    requireAuth,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const updatedCount = await notificationService.markAllRead(auth.userId);
      res.json(okResponse({ updatedCount }));
    }),
  );

  return router;
}
