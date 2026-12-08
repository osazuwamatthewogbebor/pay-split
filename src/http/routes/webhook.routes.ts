import { Router } from 'express';
import type { KycService } from '../../application/kyc.service.js';
import type { SplitExecutionService } from '../../application/split-execution.service.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { okResponse, type AppRequest } from '../types.js';

export function createWebhookRouter(params: {
  splitExecutionService: SplitExecutionService;
  kycService: KycService;
}): Router {
  const router = Router();

  router.post(
    '/webhooks/paystack',
    asyncHandler(async (req, res) => {
      const rawBody = (req as AppRequest).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
      const sig = req.header('x-paystack-signature');
      const out = await params.splitExecutionService.handlePaymentWebhook(
        'paystack',
        rawBody,
        sig,
        req.body as unknown,
      );
      res.status(200).json(okResponse(out));
    }),
  );

  router.post(
    '/webhooks/dojah',
    asyncHandler(async (req, res) => {
      const rawBody = (req as AppRequest).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
      const headers: Record<string, string | undefined> = {
        'x-dojah-signature': req.header('x-dojah-signature'),
        'x-signature': req.header('x-signature'),
      };
      const out = await params.kycService.handleWebhook(
        'dojah',
        rawBody,
        headers,
        req.body as unknown,
      );
      res.status(200).json(okResponse(out));
    }),
  );

  return router;
}
