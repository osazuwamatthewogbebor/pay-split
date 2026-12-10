import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type pino from 'pino';
import type { AppDatabase } from './adapters/db/index.js';
import type { RegionPaymentRouter } from './adapters/payments/router.js';
import type { AdminService } from './application/admin.service.js';
import type { AuthService } from './application/auth.service.js';
import type { BeneficiaryService } from './application/beneficiary.service.js';
import type { DashboardService } from './application/dashboard.service.js';
import type { KycService } from './application/kyc.service.js';
import type { MeService } from './application/me.service.js';
import type { NotificationService } from './application/notification.service.js';
import type { ReconciliationService } from './application/reconciliation.service.js';
import type { SalaryAccountService } from './application/salary-account.service.js';
import type { SplitExecutionService } from './application/split-execution.service.js';
import type { SplitRuleService } from './application/split-rule.service.js';
import type { TransactionService } from './application/transaction.service.js';
import type { WalletService } from './application/wallet.service.js';
import type { InProcessMetrics } from './config/metrics.js';
import { DomainError } from './domain/errors.js';
import type { FeeCalculator } from './domain/fees.js';
import { createAuthMiddleware } from './http/middleware/auth.middleware.js';
import { createErrorMiddleware } from './http/middleware/error.middleware.js';
import { createIdempotencyMiddleware } from './http/middleware/idempotency.middleware.js';
import { createRateLimiters } from './http/middleware/rate-limit.middleware.js';
import { createRequestIdMiddleware } from './http/middleware/request-id.middleware.js';
import { buildOpenApiDocument } from './http/openapi/registry.js';
import { createAdminRouter } from './http/routes/admin.routes.js';
import { createAuthRouter } from './http/routes/auth.routes.js';
import { createBeneficiaryRouter } from './http/routes/beneficiary.routes.js';
import { createDashboardAndTxRouter } from './http/routes/dashboard-tx.routes.js';
import { createHealthRouter } from './http/routes/health.routes.js';
import { createKycRouter } from './http/routes/kyc.routes.js';
import { createMeRouter } from './http/routes/me.routes.js';
import { createMetaRouter } from './http/routes/meta.routes.js';
import { createSalaryAccountRouter } from './http/routes/salary-account.routes.js';
import { createSplitRouter } from './http/routes/split.routes.js';
import { createWebhookRouter } from './http/routes/webhook.routes.js';
import { createWalletRouter } from './http/routes/wallet.routes.js';
import type { AppRequest } from './http/types.js';

export interface AppDependencies {
  db: AppDatabase;
  logger: pino.Logger;
  metrics: InProcessMetrics;
  jwtAccessSecret: string;
  appBaseUrl: string;
  enableRateLimit: boolean;
  paymentRouter: RegionPaymentRouter;
  feeCalculator: FeeCalculator;
  authService: AuthService;
  meService: MeService;
  kycService: KycService;
  salaryAccountService: SalaryAccountService;
  walletService: WalletService;
  beneficiaryService: BeneficiaryService;
  splitRuleService: SplitRuleService;
  splitExecutionService: SplitExecutionService;
  dashboardService: DashboardService;
  transactionService: TransactionService;
  notificationService: NotificationService;
  reconciliationService: ReconciliationService;
  adminService: AdminService;
}

export function buildApp(deps: AppDependencies): Express {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
    }),
  );
  app.use(cors());
  app.use(createRequestIdMiddleware(deps.metrics));

  if (deps.logger.level !== 'silent') {
    app.use(pinoHttp({ logger: deps.logger }));
  }

  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as AppRequest).rawBody = buf;
      },
    }),
  );

  const limiters = createRateLimiters(deps.enableRateLimit);
  app.use(limiters.generalLimiter);

  const authMw = createAuthMiddleware(deps.db, deps.jwtAccessSecret);
  const openApiDoc = buildOpenApiDocument(deps.appBaseUrl);

  app.use(createHealthRouter(deps.db));
  app.get('/', (_req, res) => {
    res.json({ name: 'PaySplit API', docs: '/docs', openapi: '/openapi.json', health: '/health/ready' });
  });
  app.get('/openapi.json', (_req, res) => {
    res.json(openApiDoc);
  });
  app.get('/docs', (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html>
  <head>
    <title>PaySplit API Reference</title>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
  </head>
  <body>
    <script id="api-reference" data-url="/openapi.json"></script>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
  </body>
</html>`);
  });

  const v1 = express.Router();
  v1.use(
    createMetaRouter({
      paymentRouter: deps.paymentRouter,
      feeCalculator: deps.feeCalculator,
    }),
  );
  v1.use(
    createAuthRouter({
      authService: deps.authService,
      requireAuth: authMw.requireAuth,
      authLimiter: limiters.authLimiter,
    }),
  );
  v1.use(
    createMeRouter({
      meService: deps.meService,
      notificationService: deps.notificationService,
      requireAuth: authMw.requireAuth,
      requireEmailVerified: authMw.requireEmailVerified,
    }),
  );
  v1.use(
    createKycRouter({
      kycService: deps.kycService,
      requireAuth: authMw.requireAuth,
      requireEmailVerified: authMw.requireEmailVerified,
      kycLimiter: limiters.kycLookupLimiter,
    }),
  );
  v1.use(
    createSalaryAccountRouter({
      salaryAccountService: deps.salaryAccountService,
      requireAuth: authMw.requireAuth,
      requireKycApproved: authMw.requireKycApproved,
    }),
  );
  v1.use(
    createWalletRouter({
      walletService: deps.walletService,
      requireAuth: authMw.requireAuth,
      requireKycApproved: authMw.requireKycApproved,
      financialLimiter: limiters.financialLimiter,
      moveIdempotency: createIdempotencyMiddleware(deps.db, 'wallet_move'),
    }),
  );
  v1.use(
    createBeneficiaryRouter({
      beneficiaryService: deps.beneficiaryService,
      requireAuth: authMw.requireAuth,
      kycLookupLimiter: limiters.kycLookupLimiter,
    }),
  );
  v1.use(
    createSplitRouter({
      splitRuleService: deps.splitRuleService,
      splitExecutionService: deps.splitExecutionService,
      requireAuth: authMw.requireAuth,
      requireKycApproved: authMw.requireKycApproved,
      financialLimiter: limiters.financialLimiter,
      runNowIdempotency: createIdempotencyMiddleware(deps.db, 'split_run_now'),
    }),
  );
  v1.use(
    createDashboardAndTxRouter({
      dashboardService: deps.dashboardService,
      transactionService: deps.transactionService,
      notificationService: deps.notificationService,
      requireAuth: authMw.requireAuth,
    }),
  );
  v1.use(
    createWebhookRouter({
      splitExecutionService: deps.splitExecutionService,
      kycService: deps.kycService,
    }),
  );
  v1.use(
    createAdminRouter({
      authService: deps.authService,
      adminService: deps.adminService,
      reconciliationService: deps.reconciliationService,
      requireAuth: authMw.requireAuth,
      requireAdminPortal: authMw.requirePortal('ADMIN'),
      requirePermission: authMw.requirePermission,
      authLimiter: limiters.authLimiter,
      adminPayInIdempotency: createIdempotencyMiddleware(deps.db, 'admin_payin'),
    }),
  );

  app.use('/api/v1', v1);

  app.use((_req, _res, next) => {
    next(new DomainError('NOT_FOUND', 'Route not found', 404));
  });
  app.use(createErrorMiddleware(deps.logger));

  return app;
}
