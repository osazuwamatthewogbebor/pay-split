import { Router, type RequestHandler } from 'express';
import type { z } from 'zod';
import type { SplitExecutionService } from '../../application/split-execution.service.js';
import type { SplitRuleService } from '../../application/split-rule.service.js';
import { DomainError } from '../../domain/errors.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.middleware.js';
import {
  createSplitRuleSchema,
  listSplitRulesQuerySchema,
  paginationQuerySchema,
  updateSplitRuleSchema,
  uuidParamSchema,
} from '../schemas/api.schemas.js';
import { getAuth, getParam, okResponse } from '../types.js';

export function createSplitRouter(params: {
  splitRuleService: SplitRuleService;
  splitExecutionService: SplitExecutionService;
  requireAuth: RequestHandler;
  requireKycApproved: RequestHandler;
  financialLimiter: RequestHandler;
  runNowIdempotency: RequestHandler;
}): Router {
  const router = Router();
  const {
    splitRuleService,
    splitExecutionService,
    requireAuth,
    requireKycApproved,
    financialLimiter,
    runNowIdempotency,
  } = params;

  router.get(
    '/split-rules',
    requireAuth,
    validateQuery(listSplitRulesQuerySchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const q = req.query as unknown as z.infer<typeof listSplitRulesQuerySchema>;
      res.json(okResponse(await splitRuleService.listRules(auth.userId, q)));
    }),
  );

  router.post(
    '/split-rules',
    requireAuth,
    validateBody(createSplitRuleSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as z.infer<typeof createSplitRuleSchema>;
      const created = await splitRuleService.createRule(auth.userId, body);
      res.status(201).json(okResponse(created));
    }),
  );

  router.get(
    '/split-rules/:id',
    requireAuth,
    validateParams(uuidParamSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await splitRuleService.getRuleDetail(auth.userId, getParam(req, 'id'))));
    }),
  );

  router.patch(
    '/split-rules/:id',
    requireAuth,
    validateParams(uuidParamSchema),
    validateBody(updateSplitRuleSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as z.infer<typeof updateSplitRuleSchema>;
      res.json(
        okResponse(await splitRuleService.updateRule(auth.userId, getParam(req, 'id'), body)),
      );
    }),
  );

  router.post(
    '/split-rules/:id/activate',
    requireAuth,
    requireKycApproved,
    validateParams(uuidParamSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(
        okResponse(
          await splitRuleService.setRuleStatus(auth.userId, getParam(req, 'id'), 'ACTIVE'),
        ),
      );
    }),
  );

  router.post(
    '/split-rules/:id/pause',
    requireAuth,
    validateParams(uuidParamSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(
        okResponse(
          await splitRuleService.setRuleStatus(auth.userId, getParam(req, 'id'), 'PAUSED'),
        ),
      );
    }),
  );

  router.post(
    '/split-rules/:id/resume',
    requireAuth,
    requireKycApproved,
    validateParams(uuidParamSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(
        okResponse(
          await splitRuleService.setRuleStatus(auth.userId, getParam(req, 'id'), 'ACTIVE'),
        ),
      );
    }),
  );

  router.delete(
    '/split-rules/:id',
    requireAuth,
    validateParams(uuidParamSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await splitRuleService.deleteRule(auth.userId, getParam(req, 'id'))));
    }),
  );

  router.post(
    '/splits/preview',
    requireAuth,
    requireKycApproved,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(okResponse(await splitExecutionService.previewRunNow(auth.userId)));
    }),
  );

  router.post(
    '/splits/run-now',
    requireAuth,
    requireKycApproved,
    financialLimiter,
    runNowIdempotency,
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const key = req.header('idempotency-key')?.trim();
      if (!key) {
        throw new DomainError('VALIDATION_ERROR', 'Missing Idempotency-Key header', 400);
      }
      const out = await splitExecutionService.runNow(auth.userId, key);
      res.status(201).json(okResponse(out));
    }),
  );

  router.get(
    '/splits',
    requireAuth,
    validateQuery(paginationQuerySchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      const q = req.query as unknown as z.infer<typeof paginationQuerySchema>;
      res.json(okResponse(await splitExecutionService.listExecutions(auth.userId, q)));
    }),
  );

  router.get(
    '/splits/:id',
    requireAuth,
    validateParams(uuidParamSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(
        okResponse(
          await splitExecutionService.getExecutionDetail(auth.userId, getParam(req, 'id')),
        ),
      );
    }),
  );

  router.post(
    '/splits/:id/reconcile',
    requireAuth,
    requireKycApproved,
    validateParams(uuidParamSchema),
    asyncHandler(async (req, res) => {
      const auth = getAuth(req);
      res.json(
        okResponse(
          await splitExecutionService.reconcileExecution(auth.userId, getParam(req, 'id')),
        ),
      );
    }),
  );

  return router;
}
