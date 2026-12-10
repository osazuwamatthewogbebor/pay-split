import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import {
  adminPayInCreateSchema,
  adminPayInPreviewSchema,
  adminProfileUpdateSchema,
  adminReconcileSchema,
  adminSalaryTxQuerySchema,
  adminUsersQuerySchema,
  changePasswordSchema,
  closeAccountSchema,
  createBeneficiarySchema,
  createSplitRuleSchema,
  createWalletSchema,
  dashboardQuerySchema,
  feeQuoteSchema,
  forgotPasswordSchema,
  listSplitRulesQuerySchema,
  listTransactionsQuerySchema,
  loginSchema,
  lookupBeneficiarySchema,
  metaBanksQuerySchema,
  notificationsQuerySchema,
  paginationQuerySchema,
  receiptQuerySchema,
  referenceParamSchema,
  refreshSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  statementQuerySchema,
  submitKycIdentitySchema,
  submitKycLivenessSchema,
  updateBeneficiarySchema,
  updateNotificationPrefsSchema,
  updateProfileSchema,
  updateSalaryScheduleSchema,
  updateSplitRuleSchema,
  updateWalletSchema,
  uuidParamSchema,
  verifyEmailSchema,
  verifyKycCodeSchema,
  walletMoveBodySchema,
  walletMoveQuoteQuerySchema,
  walletTxQuerySchema,
} from '../schemas/api.schemas.js';

export function buildOpenApiDocument(serverUrl: string) {
  const registry = new OpenAPIRegistry();

  registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  });

  const genericOk = z.object({
    success: z.literal(true),
    data: z.unknown(),
  });

  const genericError = z.object({
    success: z.literal(false),
    error: z.object({
      code: z.string(),
      message: z.string(),
      requestId: z.string(),
    }),
  });

  const addRoute = (cfg: {
    method: 'get' | 'post' | 'patch' | 'delete';
    path: string;
    tag: string;
    summary: string;
    tier?: 'core' | 'nice-to-have';
    auth?: boolean;
    params?: z.AnyZodObject;
    query?: z.AnyZodObject;
    body?: z.ZodTypeAny;
  }) => {
    const request: {
      params?: z.AnyZodObject;
      query?: z.AnyZodObject;
      body?: { content: { 'application/json': { schema: z.ZodTypeAny } } };
    } = {};
    if (cfg.params) request.params = cfg.params;
    if (cfg.query) request.query = cfg.query;
    if (cfg.body) {
      request.body = {
        content: { 'application/json': { schema: cfg.body } },
      };
    }

    registry.registerPath({
      method: cfg.method,
      path: cfg.path,
      tags: [cfg.tag],
      summary: cfg.summary,
      ...(cfg.auth !== false ? { security: [{ bearerAuth: [] }] } : {}),
      ...(cfg.params || cfg.query || cfg.body ? { request } : {}),
      responses: {
        200: { description: 'Success', content: { 'application/json': { schema: genericOk } } },
        400: { description: 'Validation error', content: { 'application/json': { schema: genericError } } },
      },
      ...({ 'x-tier': cfg.tier ?? 'core' } as Record<string, unknown>),
    });
  };

  // Health & Meta
  addRoute({ method: 'get', path: '/health', tag: 'Health', summary: 'Liveness probe', auth: false });
  addRoute({ method: 'get', path: '/health/ready', tag: 'Health', summary: 'Database readiness probe', auth: false });
  addRoute({ method: 'get', path: '/api/v1/meta/countries', tag: 'Meta', summary: 'Supported countries, currencies, and KYC rules', auth: false });
  addRoute({ method: 'get', path: '/api/v1/meta/banks', tag: 'Meta', summary: 'Supported banks for payouts', auth: false, query: metaBanksQuerySchema });
  addRoute({ method: 'get', path: '/api/v1/meta/categories', tag: 'Meta', summary: 'Wallet categories, accent colors, and Beneficiary categories', auth: false });
  addRoute({ method: 'get', path: '/api/v1/meta/fees', tag: 'Meta', summary: 'Jurisdiction fee schedule', auth: false });
  addRoute({ method: 'post', path: '/api/v1/fees/quote', tag: 'Meta', summary: 'Compute fee & payment breakdown quote', body: feeQuoteSchema });

  // Auth
  addRoute({ method: 'post', path: '/api/v1/auth/register', tag: 'Auth', summary: 'Register customer account', auth: false, body: registerSchema });
  addRoute({ method: 'post', path: '/api/v1/auth/verify-email', tag: 'Auth', summary: 'Verify email with 6-digit OTP', auth: false, body: verifyEmailSchema });
  addRoute({ method: 'post', path: '/api/v1/auth/resend-verification', tag: 'Auth', summary: 'Resend email verification OTP', auth: false, body: resendVerificationSchema });
  addRoute({ method: 'post', path: '/api/v1/auth/login', tag: 'Auth', summary: 'Sign in and issue session tokens', auth: false, body: loginSchema });
  addRoute({ method: 'post', path: '/api/v1/auth/refresh', tag: 'Auth', summary: 'Rotate refresh token', auth: false, body: refreshSchema });
  addRoute({ method: 'post', path: '/api/v1/auth/logout', tag: 'Auth', summary: 'Sign out current session' });
  addRoute({ method: 'post', path: '/api/v1/auth/logout-all', tag: 'Auth', summary: 'Revoke all sessions' });
  addRoute({ method: 'post', path: '/api/v1/auth/forgot-password', tag: 'Auth', summary: 'Request password reset code', auth: false, body: forgotPasswordSchema });
  addRoute({ method: 'post', path: '/api/v1/auth/reset-password', tag: 'Auth', summary: 'Reset password using OTP', auth: false, body: resetPasswordSchema });
  addRoute({ method: 'post', path: '/api/v1/auth/change-password', tag: 'Auth', summary: 'Change password while signed in', body: changePasswordSchema });
  addRoute({ method: 'get', path: '/api/v1/auth/sessions', tag: 'Auth', summary: 'List active sessions', tier: 'nice-to-have' });
  addRoute({ method: 'delete', path: '/api/v1/auth/sessions/{id}', tag: 'Auth', summary: 'Revoke a specific session', tier: 'nice-to-have', params: uuidParamSchema });

  // Me & Settings
  addRoute({ method: 'get', path: '/api/v1/me', tag: 'Profile & Settings', summary: 'Bootstrap profile, onboarding & salary summary' });
  addRoute({ method: 'patch', path: '/api/v1/me/profile', tag: 'Profile & Settings', summary: 'Update profile, country & phone number', body: updateProfileSchema });
  addRoute({ method: 'patch', path: '/api/v1/me/salary-schedule', tag: 'Profile & Settings', summary: 'Set expected monthly salary day & timezone', body: updateSalaryScheduleSchema });
  addRoute({ method: 'get', path: '/api/v1/me/notification-preferences', tag: 'Profile & Settings', summary: 'Get notification preferences' });
  addRoute({ method: 'patch', path: '/api/v1/me/notification-preferences', tag: 'Profile & Settings', summary: 'Update notification preferences', body: updateNotificationPrefsSchema });
  addRoute({ method: 'get', path: '/api/v1/me/export', tag: 'Profile & Settings', summary: 'Export user data (JSON)', tier: 'nice-to-have' });
  addRoute({ method: 'post', path: '/api/v1/me/close', tag: 'Profile & Settings', summary: 'Close customer account', tier: 'nice-to-have', body: closeAccountSchema });

  // KYC
  addRoute({ method: 'get', path: '/api/v1/kyc/status', tag: 'KYC', summary: 'Get verification status & limits' });
  addRoute({ method: 'post', path: '/api/v1/kyc/identity', tag: 'KYC', summary: 'Submit regional identity verification', body: submitKycIdentitySchema });
  addRoute({ method: 'post', path: '/api/v1/kyc/identity/verify-code', tag: 'KYC', summary: 'Submit KYC challenge OTP', body: verifyKycCodeSchema });
  addRoute({ method: 'post', path: '/api/v1/kyc/liveness', tag: 'KYC', summary: 'Submit biometric liveness selfie', body: submitKycLivenessSchema });

  // Salary Account
  addRoute({ method: 'get', path: '/api/v1/salary-account', tag: 'Salary Account', summary: 'Get dedicated salary collection account' });
  addRoute({ method: 'post', path: '/api/v1/salary-account/provision', tag: 'Salary Account', summary: 'Provision dedicated virtual salary account' });
  addRoute({ method: 'post', path: '/api/v1/salary-account/requery', tag: 'Salary Account', summary: 'Requery virtual account for pending deposits' });

  // Wallets
  addRoute({ method: 'get', path: '/api/v1/wallets', tag: 'Wallets', summary: 'List wallets' });
  addRoute({ method: 'post', path: '/api/v1/wallets', tag: 'Wallets', summary: 'Create wallet', body: createWalletSchema });
  addRoute({ method: 'get', path: '/api/v1/wallets/{id}', tag: 'Wallets', summary: 'Get wallet detail', params: uuidParamSchema });
  addRoute({ method: 'patch', path: '/api/v1/wallets/{id}', tag: 'Wallets', summary: 'Update wallet', params: uuidParamSchema, body: updateWalletSchema });
  addRoute({ method: 'delete', path: '/api/v1/wallets/{id}', tag: 'Wallets', summary: 'Delete empty wallet', params: uuidParamSchema });
  addRoute({ method: 'get', path: '/api/v1/wallets/{id}/transactions', tag: 'Wallets', summary: 'Get wallet transaction history', params: uuidParamSchema, query: walletTxQuerySchema });
  addRoute({ method: 'get', path: '/api/v1/wallets/{id}/move-to-salary/quote', tag: 'Wallets', summary: 'Quote internal wallet-to-salary move', params: uuidParamSchema, query: walletMoveQuoteQuerySchema });
  addRoute({ method: 'post', path: '/api/v1/wallets/{id}/move-to-salary', tag: 'Wallets', summary: 'Move funds from wallet to salary account', params: uuidParamSchema, body: walletMoveBodySchema });

  // Beneficiaries
  addRoute({ method: 'post', path: '/api/v1/beneficiaries/lookup', tag: 'Beneficiaries', summary: 'Resolve bank account name', body: lookupBeneficiarySchema });
  addRoute({ method: 'get', path: '/api/v1/beneficiaries', tag: 'Beneficiaries', summary: 'List beneficiaries' });
  addRoute({ method: 'post', path: '/api/v1/beneficiaries', tag: 'Beneficiaries', summary: 'Create beneficiary', body: createBeneficiarySchema });
  addRoute({ method: 'get', path: '/api/v1/beneficiaries/{id}', tag: 'Beneficiaries', summary: 'Get beneficiary detail', params: uuidParamSchema });
  addRoute({ method: 'patch', path: '/api/v1/beneficiaries/{id}', tag: 'Beneficiaries', summary: 'Update beneficiary', params: uuidParamSchema, body: updateBeneficiarySchema });
  addRoute({ method: 'delete', path: '/api/v1/beneficiaries/{id}', tag: 'Beneficiaries', summary: 'Delete beneficiary', params: uuidParamSchema });
  addRoute({ method: 'get', path: '/api/v1/beneficiaries/{id}/transactions', tag: 'Beneficiaries', summary: 'Get beneficiary transfer history', params: uuidParamSchema, query: paginationQuerySchema });

  // Split Rules & Executions
  addRoute({ method: 'get', path: '/api/v1/split-rules', tag: 'Split Rules', summary: 'List split rules & summary', query: listSplitRulesQuerySchema });
  addRoute({ method: 'post', path: '/api/v1/split-rules', tag: 'Split Rules', summary: 'Create draft split rule', body: createSplitRuleSchema });
  addRoute({ method: 'get', path: '/api/v1/split-rules/{id}', tag: 'Split Rules', summary: 'Get rule config & history', params: uuidParamSchema });
  addRoute({ method: 'patch', path: '/api/v1/split-rules/{id}', tag: 'Split Rules', summary: 'Update split rule', params: uuidParamSchema, body: updateSplitRuleSchema });
  addRoute({ method: 'post', path: '/api/v1/split-rules/{id}/activate', tag: 'Split Rules', summary: 'Activate split rule', params: uuidParamSchema });
  addRoute({ method: 'post', path: '/api/v1/split-rules/{id}/pause', tag: 'Split Rules', summary: 'Pause split rule', params: uuidParamSchema });
  addRoute({ method: 'post', path: '/api/v1/split-rules/{id}/resume', tag: 'Split Rules', summary: 'Resume paused split rule', params: uuidParamSchema });
  addRoute({ method: 'delete', path: '/api/v1/split-rules/{id}', tag: 'Split Rules', summary: 'Delete split rule', params: uuidParamSchema });
  addRoute({ method: 'post', path: '/api/v1/splits/preview', tag: 'Split Executions', summary: 'Preview manual Run Now execution' });
  addRoute({ method: 'post', path: '/api/v1/splits/run-now', tag: 'Split Executions', summary: 'Execute split manually (Run Now)' });
  addRoute({ method: 'get', path: '/api/v1/splits', tag: 'Split Executions', summary: 'List split executions', query: paginationQuerySchema });
  addRoute({ method: 'get', path: '/api/v1/splits/{id}', tag: 'Split Executions', summary: 'Get split execution breakdown', params: uuidParamSchema });
  addRoute({ method: 'post', path: '/api/v1/splits/{id}/reconcile', tag: 'Split Executions', summary: 'Reconcile pending transfers in execution', params: uuidParamSchema });

  // Dashboard, Analytics, Transactions & Notifications
  addRoute({ method: 'get', path: '/api/v1/dashboard', tag: 'Dashboard & Analytics', summary: 'Get dashboard overview', query: dashboardQuerySchema });
  addRoute({ method: 'get', path: '/api/v1/analytics', tag: 'Dashboard & Analytics', summary: 'Get cash-flow analytics' });
  addRoute({ method: 'get', path: '/api/v1/transactions', tag: 'Transactions & Statements', summary: 'Search and filter transactions', query: listTransactionsQuerySchema });
  addRoute({ method: 'get', path: '/api/v1/transactions/{id}', tag: 'Transactions & Statements', summary: 'Get transaction detail', params: uuidParamSchema });
  addRoute({ method: 'get', path: '/api/v1/transactions/{id}/receipt', tag: 'Transactions & Statements', summary: 'Download receipt (JSON/PDF)', params: uuidParamSchema, query: receiptQuerySchema });
  addRoute({ method: 'get', path: '/api/v1/statements', tag: 'Transactions & Statements', summary: 'Download reconciled statement (CSV/PDF)', query: statementQuerySchema });
  addRoute({ method: 'get', path: '/api/v1/notifications', tag: 'Notifications', summary: 'List in-app notifications', query: notificationsQuerySchema });
  addRoute({ method: 'patch', path: '/api/v1/notifications/{id}/read', tag: 'Notifications', summary: 'Mark notification as read', params: uuidParamSchema });
  addRoute({ method: 'post', path: '/api/v1/notifications/read-all', tag: 'Notifications', summary: 'Mark all notifications as read' });

  // Webhooks
  addRoute({ method: 'post', path: '/api/v1/webhooks/paystack', tag: 'Webhooks', summary: 'Paystack webhook listener', auth: false });
  addRoute({ method: 'post', path: '/api/v1/webhooks/dojah', tag: 'Webhooks', summary: 'Dojah KYC webhook listener', auth: false });

  // Admin
  addRoute({ method: 'post', path: '/api/v1/admin/auth/login', tag: 'Admin', summary: 'Admin login', auth: false, body: loginSchema });
  addRoute({ method: 'post', path: '/api/v1/admin/auth/forgot-password', tag: 'Admin', summary: 'Admin forgot password', auth: false, body: forgotPasswordSchema });
  addRoute({ method: 'post', path: '/api/v1/admin/auth/reset-password', tag: 'Admin', summary: 'Admin reset password', auth: false, body: resetPasswordSchema });
  addRoute({ method: 'get', path: '/api/v1/admin/me', tag: 'Admin', summary: 'Get admin profile' });
  addRoute({ method: 'patch', path: '/api/v1/admin/me', tag: 'Admin', summary: 'Update admin profile', body: adminProfileUpdateSchema });
  addRoute({ method: 'post', path: '/api/v1/admin/me/change-password', tag: 'Admin', summary: 'Change admin password', body: changePasswordSchema });
  addRoute({ method: 'get', path: '/api/v1/admin/overview', tag: 'Admin', summary: 'Admin dashboard metrics' });
  addRoute({ method: 'get', path: '/api/v1/admin/users', tag: 'Admin', summary: 'List & search registered users', query: adminUsersQuerySchema });
  addRoute({ method: 'get', path: '/api/v1/admin/users/{id}', tag: 'Admin', summary: 'Inspect user details, destinations, rules & splits', params: uuidParamSchema });
  addRoute({ method: 'get', path: '/api/v1/admin/salary-transactions', tag: 'Admin', summary: 'List platform-wide salary transactions', query: adminSalaryTxQuerySchema });
  addRoute({ method: 'post', path: '/api/v1/admin/pay-ins/preview', tag: 'Admin', summary: 'Preview admin salary pay-in & fee gross-up', body: adminPayInPreviewSchema });
  addRoute({ method: 'post', path: '/api/v1/admin/pay-ins', tag: 'Admin', summary: 'Initiate test salary pay-in', body: adminPayInCreateSchema });
  addRoute({ method: 'post', path: '/api/v1/admin/pay-ins/{reference}/verify', tag: 'Admin', summary: 'Verify & settle admin test pay-in', params: referenceParamSchema });
  addRoute({ method: 'get', path: '/api/v1/admin/pay-ins', tag: 'Admin', summary: 'List admin pay-in runs', query: paginationQuerySchema });
  addRoute({ method: 'get', path: '/api/v1/admin/pay-ins/{id}', tag: 'Admin', summary: 'Get admin pay-in run details', params: uuidParamSchema });
  addRoute({ method: 'post', path: '/api/v1/admin/reconciliation/run', tag: 'Admin', summary: 'Run provider-vs-ledger reconciliation', body: adminReconcileSchema });
  addRoute({ method: 'get', path: '/api/v1/admin/reconciliation', tag: 'Admin', summary: 'List reconciliation runs & mismatches' });
  addRoute({ method: 'get', path: '/api/v1/admin/audit-logs', tag: 'Admin', summary: 'List audit logs', query: paginationQuerySchema });
  addRoute({ method: 'get', path: '/api/v1/admin/metrics', tag: 'Admin', summary: 'Operational latency & outbox metrics' });

  const generator = new OpenApiGeneratorV31(registry.definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'PaySplit Backend API',
      version: '1.0.0',
      description: 'Automated salary-splitting API and double-entry ledger engine for web and mobile clients.',
    },
    servers: [{ url: serverUrl }],
  });
}
