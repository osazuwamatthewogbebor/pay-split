import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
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

  router.post(
    '/salary-account/simulate-deposit',
    requireAuth,
    requireKycApproved,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = z
        .object({
          amountMinor: z.coerce.bigint().positive().optional(),
          amountNaira: z.number().positive().optional(),
          narration: z.string().max(140).optional(),
        })
        .parse(req.body ?? {});

      const amountMinor =
        body.amountMinor ??
        (body.amountNaira !== undefined
          ? BigInt(Math.round(body.amountNaira * 100))
          : 50000000n);

      const result = await salaryAccountService.simulateSandboxSalaryDeposit({
        userId: auth.userId,
        amountMinor,
        narration: body.narration,
      });

      res.status(200).json(okResponse(result));
    }),
  );

  return router;
}
