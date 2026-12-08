import { Router, type RequestHandler } from 'express';
import type { KycService } from '../../application/kyc.service.js';
import type { KycIdentityMethod } from '../../ports/verification.port.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { validateBody } from '../middleware/validate.middleware.js';
import {
  submitKycIdentitySchema,
  submitKycLivenessSchema,
  verifyKycCodeSchema,
} from '../schemas/api.schemas.js';
import { getAuth, okResponse } from '../types.js';

export function createKycRouter(params: {
  kycService: KycService;
  requireAuth: RequestHandler;
  requireEmailVerified: RequestHandler;
  kycLimiter: RequestHandler;
}): Router {
  const router = Router();
  const { kycService, requireAuth, requireEmailVerified, kycLimiter } = params;

  router.get(
    '/kyc/status',
    requireAuth,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await kycService.getStatus(auth.userId)));
    }),
  );

  router.post(
    '/kyc/identity',
    requireAuth,
    requireEmailVerified,
    kycLimiter,
    validateBody(submitKycIdentitySchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as {
        method: KycIdentityMethod;
        identifier: string;
        dateOfBirth?: string;
      };
      res.json(okResponse(await kycService.submitIdentity(auth.userId, body)));
    }),
  );

  router.post(
    '/kyc/identity/verify-code',
    requireAuth,
    requireEmailVerified,
    kycLimiter,
    validateBody(verifyKycCodeSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as { code: string };
      res.json(okResponse(await kycService.verifyChallengeCode(auth.userId, body.code)));
    }),
  );

  router.post(
    '/kyc/liveness',
    requireAuth,
    requireEmailVerified,
    kycLimiter,
    validateBody(submitKycLivenessSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as { selfieBase64OrUrl: string };
      res.json(okResponse(await kycService.submitLiveness(auth.userId, body.selfieBase64OrUrl)));
    }),
  );

  return router;
}
