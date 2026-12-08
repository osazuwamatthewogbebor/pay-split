import { Router, type RequestHandler } from 'express';
import type { z } from 'zod';
import type { WalletService } from '../../application/wallet.service.js';
import type { WalletCategory } from '../../config/countries.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.middleware.js';
import {
  createWalletSchema,
  updateWalletSchema,
  uuidParamSchema,
  walletMoveBodySchema,
  walletMoveQuoteQuerySchema,
  walletTxQuerySchema,
} from '../schemas/api.schemas.js';
import { getAuth, getParam, okResponse } from '../types.js';

export function createWalletRouter(params: {
  walletService: WalletService;
  requireAuth: RequestHandler;
  requireKycApproved: RequestHandler;
  financialLimiter: RequestHandler;
  moveIdempotency: RequestHandler;
}): Router {
  const router = Router();
  const { walletService, requireAuth, requireKycApproved, financialLimiter, moveIdempotency } =
    params;

  router.get(
    '/wallets',
    requireAuth,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await walletService.listWallets(auth.userId)));
    }),
  );

  router.post(
    '/wallets',
    requireAuth,
    validateBody(createWalletSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as z.infer<typeof createWalletSchema>;
      const created = await walletService.createWallet(auth.userId, {
        ...body,
        category: body.category as WalletCategory,
      });
      res.status(201).json(okResponse(created));
    }),
  );

  router.get(
    '/wallets/:id',
    requireAuth,
    validateParams(uuidParamSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await walletService.getWalletDetail(auth.userId, getParam(req, 'id'))));
    }),
  );

  router.patch(
    '/wallets/:id',
    requireAuth,
    validateParams(uuidParamSchema),
    validateBody(updateWalletSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as z.infer<typeof updateWalletSchema>;
      res.json(
        okResponse(
          await walletService.updateWallet(auth.userId, getParam(req, 'id'), {
            ...body,
            category: body.category as WalletCategory | undefined,
          }),
        ),
      );
    }),
  );

  router.delete(
    '/wallets/:id',
    requireAuth,
    validateParams(uuidParamSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await walletService.deleteWallet(auth.userId, getParam(req, 'id'))));
    }),
  );

  router.get(
    '/wallets/:id/transactions',
    requireAuth,
    validateParams(uuidParamSchema),
    validateQuery(walletTxQuerySchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const q = req.query as unknown as z.infer<typeof walletTxQuerySchema>;
      res.json(
        okResponse(await walletService.getWalletTransactions(auth.userId, getParam(req, 'id'), q)),
      );
    }),
  );

  router.get(
    '/wallets/:id/move-to-salary/quote',
    requireAuth,
    requireKycApproved,
    validateParams(uuidParamSchema),
    validateQuery(walletMoveQuoteQuerySchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const q = req.query as unknown as z.infer<typeof walletMoveQuoteQuerySchema>;
      res.json(
        okResponse(
          await walletService.quoteMoveToSalary(auth.userId, getParam(req, 'id'), q.amountMinor),
        ),
      );
    }),
  );

  router.post(
    '/wallets/:id/move-to-salary',
    requireAuth,
    requireKycApproved,
    financialLimiter,
    validateParams(uuidParamSchema),
    validateBody(walletMoveBodySchema),
    moveIdempotency,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as z.infer<typeof walletMoveBodySchema>;
      res.json(
        okResponse(
          await walletService.moveToSalary(auth.userId, getParam(req, 'id'), body.amountMinor),
        ),
      );
    }),
  );

  return router;
}
