import { Router, type RequestHandler } from 'express';
import type { z } from 'zod';
import type { BeneficiaryService } from '../../application/beneficiary.service.js';
import type { BeneficiaryCategory } from '../../config/countries.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.middleware.js';
import {
  createBeneficiarySchema,
  lookupBeneficiarySchema,
  paginationQuerySchema,
  updateBeneficiarySchema,
  uuidParamSchema,
} from '../schemas/api.schemas.js';
import { getAuth, getParam, okResponse } from '../types.js';

export function createBeneficiaryRouter(params: {
  beneficiaryService: BeneficiaryService;
  requireAuth: RequestHandler;
  kycLookupLimiter: RequestHandler;
}): Router {
  const router = Router();
  const { beneficiaryService, requireAuth, kycLookupLimiter } = params;

  router.post(
    '/beneficiaries/lookup',
    requireAuth,
    kycLookupLimiter,
    validateBody(lookupBeneficiarySchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as z.infer<typeof lookupBeneficiarySchema>;
      res.json(okResponse(await beneficiaryService.lookupAccount(auth.userId, body)));
    }),
  );

  router.get(
    '/beneficiaries',
    requireAuth,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await beneficiaryService.listBeneficiaries(auth.userId)));
    }),
  );

  router.post(
    '/beneficiaries',
    requireAuth,
    kycLookupLimiter,
    validateBody(createBeneficiarySchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as z.infer<typeof createBeneficiarySchema>;
      const created = await beneficiaryService.createBeneficiary(auth.userId, {
        ...body,
        category: body.category as BeneficiaryCategory,
      });
      res.status(201).json(okResponse(created));
    }),
  );

  router.get(
    '/beneficiaries/:id',
    requireAuth,
    validateParams(uuidParamSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(
        okResponse(await beneficiaryService.getBeneficiaryDetail(auth.userId, getParam(req, 'id'))),
      );
    }),
  );

  router.patch(
    '/beneficiaries/:id',
    requireAuth,
    validateParams(uuidParamSchema),
    validateBody(updateBeneficiarySchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as z.infer<typeof updateBeneficiarySchema>;
      res.json(
        okResponse(
          await beneficiaryService.updateBeneficiary(auth.userId, getParam(req, 'id'), {
            ...body,
            category: body.category as BeneficiaryCategory | undefined,
          }),
        ),
      );
    }),
  );

  router.delete(
    '/beneficiaries/:id',
    requireAuth,
    validateParams(uuidParamSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(
        okResponse(await beneficiaryService.deleteBeneficiary(auth.userId, getParam(req, 'id'))),
      );
    }),
  );

  router.get(
    '/beneficiaries/:id/transactions',
    requireAuth,
    validateParams(uuidParamSchema),
    validateQuery(paginationQuerySchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const q = req.query as unknown as z.infer<typeof paginationQuerySchema>;
      res.json(
        okResponse(
          await beneficiaryService.getBeneficiaryTransactions(auth.userId, getParam(req, 'id'), q),
        ),
      );
    }),
  );

  return router;
}
