import { Router, type RequestHandler } from 'express';
import type { SalaryAccountService } from '../../application/salary-account.service.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { getAuth, okResponse } from '../types.js';

export function createSalaryAccountRouter(params: {
  salaryAccountService: SalaryAccountService;
  requireAuth: RequestHandler;
  requireKycApproved: RequestHandler;
}): Router {
  const router = Router();
  const { salaryAccountService, requireAuth, requireKycApproved } = params;

  router.get(
    '/salary-account',
    requireAuth,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await salaryAccountService.getSalaryAccount(auth.userId)));
    }),
  );

  router.post(
    '/salary-account/provision',
    requireAuth,
    requireKycApproved,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await salaryAccountService.provision(auth.userId)));
    }),
  );

  router.post(
    '/salary-account/requery',
    requireAuth,
    requireKycApproved,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await salaryAccountService.requery(auth.userId)));
    }),
  );

  return router;
}
