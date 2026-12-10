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
  idempotencyHeaderSchema,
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
    description?: string;
    tier?: 'core' | 'nice-to-have';
    auth?: boolean;
    params?: z.AnyZodObject;
    query?: z.AnyZodObject;
    headers?: z.AnyZodObject;
    body?: z.ZodTypeAny;
  }) => {
    const request: {
      params?: z.AnyZodObject;
      query?: z.AnyZodObject;
      headers?: z.AnyZodObject;
      body?: { content: { 'application/json': { schema: z.ZodTypeAny } } };
    } = {};
    if (cfg.params) request.params = cfg.params;
    if (cfg.query) request.query = cfg.query;
    if (cfg.headers) request.headers = cfg.headers;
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
      ...(cfg.description ? { description: cfg.description } : {}),
      ...(cfg.auth !== false ? { security: [{ bearerAuth: [] }] } : {}),
      ...(cfg.params || cfg.query || cfg.headers || cfg.body ? { request } : {}),
      responses: {
        200: { description: 'Success', content: { 'application/json': { schema: genericOk } } },
        400: { description: 'Validation error', content: { 'application/json': { schema: genericError } } },
      },
      ...({ 'x-tier': cfg.tier ?? 'core' } as Record<string, unknown>),
    });
  };

  // Health & Meta
  addRoute({
    method: 'get',
    path: '/health',
    tag: 'Health',
    summary: 'Liveness probe',
    description: 'Returns process uptime and basic status without hitting the database.',
    auth: false,
  });
  addRoute({
    method: 'get',
    path: '/health/ready',
    tag: 'Health',
    summary: 'Database readiness probe',
    description: 'Executes SELECT 1 against PostgreSQL and reports dbLatencyMs.',
    auth: false,
  });
  addRoute({
    method: 'get',
    path: '/api/v1/meta/countries',
    tag: 'Meta',
    summary: 'Supported countries, currencies, and KYC rules',
    description: 'Lists valid countryCode values (NG, US, GB, GH), phone formats, and allowed KYC methods per country.',
    auth: false,
  });
  addRoute({
    method: 'get',
    path: '/api/v1/meta/banks',
    tag: 'Meta',
    summary: 'Supported banks for payouts',
    description: 'Returns bank names and bankCode values for the selected country (used when creating beneficiaries).',
    auth: false,
    query: metaBanksQuerySchema,
  });
  addRoute({
    method: 'get',
    path: '/api/v1/meta/categories',
    tag: 'Meta',
    summary: 'Wallet categories, accent colors, and Beneficiary categories',
    description: 'Discovery endpoint returning valid enum values for wallet category, wallet accentColor, and beneficiary category.',
    auth: false,
  });
  addRoute({
    method: 'get',
    path: '/api/v1/meta/fees',
    tag: 'Meta',
    summary: 'Jurisdiction fee schedule',
    description: 'Returns active Paystack provider fee tiers and PaySplit platform fee policy settings.',
    auth: false,
  });
  addRoute({
    method: 'post',
    path: '/api/v1/fees/quote',
    tag: 'Meta',
    summary: 'Compute fee & payment breakdown quote',
    description: 'Calculates providerFeeMinor, platformFeeMinor, totalFeeMinor, and gross/net amounts in minor units (kobo).',
    body: feeQuoteSchema,
  });

  // Auth
  addRoute({
    method: 'post',
    path: '/api/v1/auth/register',
    tag: 'Auth',
    summary: 'Register customer account',
    description: 'Creates a CUSTOMER user (currency NGN, countryCode null until profile setup) and queues a 6-digit verification OTP email.',
    auth: false,
    body: registerSchema,
  });
  addRoute({
    method: 'post',
    path: '/api/v1/auth/verify-email',
    tag: 'Auth',
    summary: 'Verify email with 6-digit OTP',
    description: 'Confirms email ownership with the 6-digit OTP from email (or server console logs if EMAIL_PROVIDER=console). Unlocks profile setup and KYC.',
    auth: false,
    body: verifyEmailSchema,
  });
  addRoute({
    method: 'post',
    path: '/api/v1/auth/resend-verification',
    tag: 'Auth',
    summary: 'Resend email verification OTP',
    auth: false,
    body: resendVerificationSchema,
  });
  addRoute({
    method: 'post',
    path: '/api/v1/auth/login',
    tag: 'Auth',
    summary: 'Sign in and issue session tokens',
    description: 'Returns accessToken and refreshToken. Copy data.accessToken into Bearer Auth (Authorize) to test protected endpoints.',
    auth: false,
    body: loginSchema,
  });
  addRoute({ method: 'post', path: '/api/v1/auth/refresh', tag: 'Auth', summary: 'Rotate refresh token', auth: false, body: refreshSchema });
  addRoute({ method: 'post', path: '/api/v1/auth/logout', tag: 'Auth', summary: 'Sign out current session' });
  addRoute({ method: 'post', path: '/api/v1/auth/logout-all', tag: 'Auth', summary: 'Revoke all sessions' });
  addRoute({ method: 'post', path: '/api/v1/auth/forgot-password', tag: 'Auth', summary: 'Request password reset code', auth: false, body: forgotPasswordSchema });
  addRoute({ method: 'post', path: '/api/v1/auth/reset-password', tag: 'Auth', summary: 'Reset password using OTP', auth: false, body: resetPasswordSchema });
  addRoute({ method: 'post', path: '/api/v1/auth/change-password', tag: 'Auth', summary: 'Change password while signed in', body: changePasswordSchema });
  addRoute({ method: 'get', path: '/api/v1/auth/sessions', tag: 'Auth', summary: 'List active sessions', tier: 'nice-to-have' });
  addRoute({ method: 'delete', path: '/api/v1/auth/sessions/{id}', tag: 'Auth', summary: 'Revoke a specific session', tier: 'nice-to-have', params: uuidParamSchema });

  // Me & Settings
  addRoute({
    method: 'get',
    path: '/api/v1/me',
    tag: 'Profile & Settings',
    summary: 'Bootstrap profile, onboarding & salary summary',
    description: 'Returns profile, KYC status, salary account state, nextOnboardingStep checklist, and blockedActions.',
  });
  addRoute({
    method: 'patch',
    path: '/api/v1/me/profile',
    tag: 'Profile & Settings',
    summary: 'Update profile, country & phone number',
    description: 'Requires verified email. Set countryCode (e.g. NG) and matching phoneNumber here before starting KYC or provisioning a salary account.',
    body: updateProfileSchema,
  });
  addRoute({
    method: 'patch',
    path: '/api/v1/me/salary-schedule',
    tag: 'Profile & Settings',
    summary: 'Set expected monthly salary day & timezone',
    description: 'Configures reminder dates (UPCOMING_EXPECTED_SALARY 2 days prior). Does not auto-trigger splits; splits trigger on actual salary arrival or Run Now.',
    body: updateSalaryScheduleSchema,
  });
  addRoute({ method: 'get', path: '/api/v1/me/notification-preferences', tag: 'Profile & Settings', summary: 'Get notification preferences' });
  addRoute({ method: 'patch', path: '/api/v1/me/notification-preferences', tag: 'Profile & Settings', summary: 'Update notification preferences', body: updateNotificationPrefsSchema });
  addRoute({ method: 'get', path: '/api/v1/me/export', tag: 'Profile & Settings', summary: 'Export user data (JSON)', tier: 'nice-to-have' });
  addRoute({ method: 'post', path: '/api/v1/me/close', tag: 'Profile & Settings', summary: 'Close customer account', tier: 'nice-to-have', body: closeAccountSchema });

  // KYC
  addRoute({
    method: 'get',
    path: '/api/v1/kyc/status',
    tag: 'KYC',
    summary: 'Get verification status & limits',
    description: 'Returns identityStatus, livenessStatus, overall status, and tier (TIER_0 until APPROVED, then TIER_1).',
  });
  addRoute({
    method: 'post',
    path: '/api/v1/kyc/identity',
    tag: 'KYC',
    summary: 'Submit regional identity verification',
    description: 'Step 1 of KYC (requires verified email and profile countryCode + phoneNumber). Calls Dojah BVN/NIN sandbox lookup for Nigeria and sets identityStatus=APPROVED when valid.',
    body: submitKycIdentitySchema,
  });
  addRoute({
    method: 'post',
    path: '/api/v1/kyc/identity/verify-code',
    tag: 'KYC',
    summary: 'Submit KYC challenge OTP',
    description: 'Optional Step 1b only needed if identity check returned challengeRequired / ACTION_REQUIRED.',
    body: verifyKycCodeSchema,
  });
  addRoute({
    method: 'post',
    path: '/api/v1/kyc/liveness',
    tag: 'KYC',
    summary: 'Submit biometric liveness selfie',
    description: 'Step 2 of KYC (requires identityStatus=APPROVED). Sends selfieBase64OrUrl transiently to Dojah verify endpoint; promotes overall KYC status to APPROVED.',
    body: submitKycLivenessSchema,
  });

  // Salary Account
  addRoute({
    method: 'get',
    path: '/api/v1/salary-account',
    tag: 'Salary Account',
    summary: 'Get dedicated salary collection account',
    description: 'Returns assigned virtual bank account details and live ledger balance.',
  });
  addRoute({
    method: 'post',
    path: '/api/v1/salary-account/provision',
    tag: 'Salary Account',
    summary: 'Provision dedicated virtual salary account',
    description: 'Requires KYC APPROVED. Calls Paystack to create a customer + Dedicated Virtual Account (test-bank in sandbox) so the user can receive salary deposits.',
  });
  addRoute({
    method: 'post',
    path: '/api/v1/salary-account/requery',
    tag: 'Salary Account',
    summary: 'Requery virtual account for pending deposits',
    description: 'Requires KYC APPROVED. Polls Paystack DVA requery + verifies pending pay-ins if webhooks were delayed.',
  });

  // Wallets
  addRoute({ method: 'get', path: '/api/v1/wallets', tag: 'Wallets', summary: 'List wallets' });
  addRoute({
    method: 'post',
    path: '/api/v1/wallets',
    tag: 'Wallets',
    summary: 'Create wallet',
    description: 'Creates an internal purpose-based savings wallet backed by its own double-entry USER_WALLET ledger account.',
    body: createWalletSchema,
  });
  addRoute({ method: 'get', path: '/api/v1/wallets/{id}', tag: 'Wallets', summary: 'Get wallet detail', params: uuidParamSchema });
  addRoute({ method: 'patch', path: '/api/v1/wallets/{id}', tag: 'Wallets', summary: 'Update wallet', params: uuidParamSchema, body: updateWalletSchema });
  addRoute({ method: 'delete', path: '/api/v1/wallets/{id}', tag: 'Wallets', summary: 'Delete empty wallet', params: uuidParamSchema });
  addRoute({ method: 'get', path: '/api/v1/wallets/{id}/transactions', tag: 'Wallets', summary: 'Get wallet transaction history', params: uuidParamSchema, query: walletTxQuerySchema });
  addRoute({ method: 'get', path: '/api/v1/wallets/{id}/move-to-salary/quote', tag: 'Wallets', summary: 'Quote internal wallet-to-salary move', params: uuidParamSchema, query: walletMoveQuoteQuerySchema });
  addRoute({
    method: 'post',
    path: '/api/v1/wallets/{id}/move-to-salary',
    tag: 'Wallets',
    summary: 'Move funds from wallet to salary account',
    description: 'Transfers funds internally back to USER_SALARY_ACCOUNT. Requires Idempotency-Key header and KYC APPROVED.',
    params: uuidParamSchema,
    headers: idempotencyHeaderSchema,
    body: walletMoveBodySchema,
  });

  // Beneficiaries
  addRoute({
    method: 'post',
    path: '/api/v1/beneficiaries/lookup',
    tag: 'Beneficiaries',
    summary: 'Resolve bank account name',
    description: 'Calls Paystack /bank/resolve to verify accountName before creating a beneficiary.',
    body: lookupBeneficiarySchema,
  });
  addRoute({ method: 'get', path: '/api/v1/beneficiaries', tag: 'Beneficiaries', summary: 'List beneficiaries' });
  addRoute({
    method: 'post',
    path: '/api/v1/beneficiaries',
    tag: 'Beneficiaries',
    summary: 'Create beneficiary',
    description: 'Verifies bank account, creates a Paystack transfer recipient, encrypts the account number at rest, and returns masked account details.',
    body: createBeneficiarySchema,
  });
  addRoute({ method: 'get', path: '/api/v1/beneficiaries/{id}', tag: 'Beneficiaries', summary: 'Get beneficiary detail', params: uuidParamSchema });
  addRoute({ method: 'patch', path: '/api/v1/beneficiaries/{id}', tag: 'Beneficiaries', summary: 'Update beneficiary', params: uuidParamSchema, body: updateBeneficiarySchema });
  addRoute({ method: 'delete', path: '/api/v1/beneficiaries/{id}', tag: 'Beneficiaries', summary: 'Delete beneficiary', params: uuidParamSchema });
  addRoute({ method: 'get', path: '/api/v1/beneficiaries/{id}/transactions', tag: 'Beneficiaries', summary: 'Get beneficiary transfer history', params: uuidParamSchema, query: paginationQuerySchema });

  // Split Rules & Executions
  addRoute({ method: 'get', path: '/api/v1/split-rules', tag: 'Split Rules', summary: 'List split rules & summary', query: listSplitRulesQuerySchema });
  addRoute({
    method: 'post',
    path: '/api/v1/split-rules',
    tag: 'Split Rules',
    summary: 'Create draft split rule',
    description: 'Creates a rule in DRAFT status. Total ACTIVE percentage rules cannot exceed 10000 bps (100%). Only one non-archived rule is allowed per destination.',
    body: createSplitRuleSchema,
  });
  addRoute({ method: 'get', path: '/api/v1/split-rules/{id}', tag: 'Split Rules', summary: 'Get rule config & history', params: uuidParamSchema });
  addRoute({ method: 'patch', path: '/api/v1/split-rules/{id}', tag: 'Split Rules', summary: 'Update split rule', params: uuidParamSchema, body: updateSplitRuleSchema });
  addRoute({
    method: 'post',
    path: '/api/v1/split-rules/{id}/activate',
    tag: 'Split Rules',
    summary: 'Activate split rule',
    description: 'Requires KYC APPROVED. Promotes a DRAFT rule to ACTIVE so future salary arrivals and Run Now include it.',
    params: uuidParamSchema,
  });
  addRoute({ method: 'post', path: '/api/v1/split-rules/{id}/pause', tag: 'Split Rules', summary: 'Pause split rule', params: uuidParamSchema });
  addRoute({ method: 'post', path: '/api/v1/split-rules/{id}/resume', tag: 'Split Rules', summary: 'Resume paused split rule', params: uuidParamSchema });
  addRoute({ method: 'delete', path: '/api/v1/split-rules/{id}', tag: 'Split Rules', summary: 'Delete split rule', params: uuidParamSchema });
  addRoute({
    method: 'post',
    path: '/api/v1/splits/preview',
    tag: 'Split Executions',
    summary: 'Preview manual Run Now execution',
    description: 'Dry-run evaluation showing exact minor-unit allocations, fees, skipped rules, and remaining salary balance without moving funds.',
  });
  addRoute({
    method: 'post',
    path: '/api/v1/splits/run-now',
    tag: 'Split Executions',
    summary: 'Execute split manually (Run Now)',
    description: 'Requires KYC APPROVED, available USER_SALARY_ACCOUNT balance, and Idempotency-Key header. Executes active rules in priority order.',
    headers: idempotencyHeaderSchema,
  });
  addRoute({ method: 'get', path: '/api/v1/splits', tag: 'Split Executions', summary: 'List split executions', query: paginationQuerySchema });
  addRoute({ method: 'get', path: '/api/v1/splits/{id}', tag: 'Split Executions', summary: 'Get split execution breakdown', params: uuidParamSchema });
  addRoute({
    method: 'post',
    path: '/api/v1/splits/{id}/reconcile',
    tag: 'Split Executions',
    summary: 'Reconcile pending transfers in execution',
    description: 'Actively queries Paystack verifyTransfer for any PENDING/UNCERTAIN beneficiary payouts in this execution.',
    params: uuidParamSchema,
  });

  // Dashboard, Analytics, Transactions & Notifications
  addRoute({ method: 'get', path: '/api/v1/dashboard', tag: 'Dashboard & Analytics', summary: 'Get dashboard overview', query: dashboardQuerySchema });
  addRoute({ method: 'get', path: '/api/v1/analytics', tag: 'Dashboard & Analytics', summary: 'Get cash-flow analytics' });
  addRoute({ method: 'get', path: '/api/v1/transactions', tag: 'Transactions & Statements', summary: 'Search and filter transactions', query: listTransactionsQuerySchema });
  addRoute({ method: 'get', path: '/api/v1/transactions/{id}', tag: 'Transactions & Statements', summary: 'Get transaction detail', params: uuidParamSchema });
  addRoute({
    method: 'get',
    path: '/api/v1/transactions/{id}/receipt',
    tag: 'Transactions & Statements',
    summary: 'Download receipt (JSON/PDF)',
    description: 'Generates receipt on demand from ledger records when status=SUCCESS (returns 409 otherwise).',
    params: uuidParamSchema,
    query: receiptQuerySchema,
  });
  addRoute({
    method: 'get',
    path: '/api/v1/statements',
    tag: 'Transactions & Statements',
    summary: 'Download reconciled statement (CSV/PDF)',
    description: 'Generates CSV or PDF statement on the fly for the requested date range.',
    query: statementQuerySchema,
  });
  addRoute({ method: 'get', path: '/api/v1/notifications', tag: 'Notifications', summary: 'List in-app notifications', query: notificationsQuerySchema });
  addRoute({ method: 'patch', path: '/api/v1/notifications/{id}/read', tag: 'Notifications', summary: 'Mark notification as read', params: uuidParamSchema });
  addRoute({ method: 'post', path: '/api/v1/notifications/read-all', tag: 'Notifications', summary: 'Mark all notifications as read' });

  // Webhooks
  addRoute({
    method: 'post',
    path: '/api/v1/webhooks/paystack',
    tag: 'Webhooks',
    summary: 'Paystack webhook listener',
    description: 'Called by Paystack with x-paystack-signature (HMAC-SHA512 over raw body). Handles charge.success (salary arrival + automatic split) and transfer.success/failed/reversed.',
    auth: false,
  });
  addRoute({
    method: 'post',
    path: '/api/v1/webhooks/dojah',
    tag: 'Webhooks',
    summary: 'Dojah KYC webhook listener',
    description: 'Called by Dojah with x-dojah-signature / x-signature HMAC-SHA256 verification.',
    auth: false,
  });

  // Admin
  addRoute({
    method: 'post',
    path: '/api/v1/admin/auth/login',
    tag: 'Admin',
    summary: 'Admin login',
    description: 'Signs in a SUPPORT_ADMIN or SUPER_ADMIN user (seeded via npm run seed:admin). Copy accessToken into Bearer Auth to run admin pay-ins and reconciliation.',
    auth: false,
    body: loginSchema,
  });
  addRoute({ method: 'post', path: '/api/v1/admin/auth/forgot-password', tag: 'Admin', summary: 'Admin forgot password', auth: false, body: forgotPasswordSchema });
  addRoute({ method: 'post', path: '/api/v1/admin/auth/reset-password', tag: 'Admin', summary: 'Admin reset password', auth: false, body: resetPasswordSchema });
  addRoute({ method: 'get', path: '/api/v1/admin/me', tag: 'Admin', summary: 'Get admin profile' });
  addRoute({ method: 'patch', path: '/api/v1/admin/me', tag: 'Admin', summary: 'Update admin profile', body: adminProfileUpdateSchema });
  addRoute({ method: 'post', path: '/api/v1/admin/me/change-password', tag: 'Admin', summary: 'Change admin password', body: changePasswordSchema });
  addRoute({ method: 'get', path: '/api/v1/admin/overview', tag: 'Admin', summary: 'Admin dashboard metrics' });
  addRoute({
    method: 'get',
    path: '/api/v1/admin/users',
    tag: 'Admin',
    summary: 'List & search registered users',
    description: 'Returns customer IDs, KYC statuses, DVA status, and eligibleForPayIn flag so admins can target a user for sandbox salary pay-in.',
    query: adminUsersQuerySchema,
  });
  addRoute({ method: 'get', path: '/api/v1/admin/users/{id}', tag: 'Admin', summary: 'Inspect user details, destinations, rules & splits', params: uuidParamSchema });
  addRoute({ method: 'get', path: '/api/v1/admin/salary-transactions', tag: 'Admin', summary: 'List platform-wide salary transactions', query: adminSalaryTxQuerySchema });
  addRoute({ method: 'post', path: '/api/v1/admin/pay-ins/preview', tag: 'Admin', summary: 'Preview admin salary pay-in & fee gross-up', body: adminPayInPreviewSchema });
  addRoute({
    method: 'post',
    path: '/api/v1/admin/pay-ins',
    tag: 'Admin',
    summary: 'Initiate test salary pay-in',
    description: 'SUPER_ADMIN only; requires Idempotency-Key header. Target user must have KYC APPROVED + DVA PROVISIONED. In sandbox_bank_charge mode (requires sk_test_ key), automatically executes Paystack test bank /charge + OTP 123456, credits salary, and runs active split rules.',
    headers: idempotencyHeaderSchema,
    body: adminPayInCreateSchema,
  });
  addRoute({
    method: 'post',
    path: '/api/v1/admin/pay-ins/{reference}/verify',
    tag: 'Admin',
    summary: 'Verify & settle admin test pay-in',
    description: 'Verifies a pending checkout or bank pay-in by providerReference, credits salary ledger, and triggers automatic split if not already settled.',
    params: referenceParamSchema,
  });
  addRoute({ method: 'get', path: '/api/v1/admin/pay-ins', tag: 'Admin', summary: 'List admin pay-in runs', query: paginationQuerySchema });
  addRoute({ method: 'get', path: '/api/v1/admin/pay-ins/{id}', tag: 'Admin', summary: 'Get admin pay-in run details', params: uuidParamSchema });
  addRoute({
    method: 'post',
    path: '/api/v1/admin/reconciliation/run',
    tag: 'Admin',
    summary: 'Run provider-vs-ledger reconciliation',
    description: 'Heals stale PENDING/UNCERTAIN transfers, checks Paystack transaction/transfer parity, and verifies SUM(debits) === SUM(credits) globally.',
    body: adminReconcileSchema,
  });
  addRoute({ method: 'get', path: '/api/v1/admin/reconciliation', tag: 'Admin', summary: 'List reconciliation runs & mismatches' });
  addRoute({ method: 'get', path: '/api/v1/admin/audit-logs', tag: 'Admin', summary: 'List audit logs', query: paginationQuerySchema });
  addRoute({ method: 'get', path: '/api/v1/admin/metrics', tag: 'Admin', summary: 'Operational latency & outbox metrics' });

  const generator = new OpenApiGeneratorV31(registry.definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'PaySplit Backend API',
      version: '1.0.0',
      description: [
        'Automated salary-splitting API and double-entry ledger engine for web and mobile clients.',
        '',
        '### Amounts & Units',
        '- **Money fields** (`targetSalaryMinor`, `amountMinor`, `targetAmountMinor`): integer strings in minor currency units (`100` kobo = `1` NGN, so `"5000000"` = 50,000.00 NGN).',
        '- **Percentage split rules** (`allocationValue` when `allocationMethod=PERCENTAGE`): basis points `1`-`10000` (`"2000"` = 20.00%, `"10000"` = 100.00%).',
        '- **Idempotency-Key header**: required on `POST /api/v1/wallets/{id}/move-to-salary`, `POST /api/v1/splits/run-now`, and `POST /api/v1/admin/pay-ins`.',
        '',
        '### Testing KYC Step-by-Step',
        '1. Register (`POST /api/v1/auth/register`), verify email OTP (`POST /api/v1/auth/verify-email`), and login (`POST /api/v1/auth/login`) -> set Bearer Auth token.',
        '2. Complete profile (`PATCH /api/v1/me/profile`) with `countryCode: "NG"` and a matching phone number (e.g. `"+2348034567890"`).',
        '3. Submit identity (`POST /api/v1/kyc/identity`) with `method: "BVN"` or `"NIN"` and a valid Dojah sandbox identifier.',
        '4. Submit selfie liveness (`POST /api/v1/kyc/liveness`) with `selfieBase64OrUrl`. Confirm `status === "APPROVED"` via `GET /api/v1/kyc/status`.',
        '',
        '### Testing User Receiving Salary',
        '1. Provision virtual account (`POST /api/v1/salary-account/provision`), create a wallet/beneficiary + split rule, and activate the split rule (`POST /api/v1/split-rules/{id}/activate`).',
        '2. Sign in as admin (`POST /api/v1/admin/auth/login`) and switch Bearer Auth to the admin `accessToken`.',
        '3. Call `POST /api/v1/admin/pay-ins` (`Idempotency-Key` header + `targetUserId` + `targetSalaryMinor` + `mode: "sandbox_bank_charge"`). PaySplit charges Paystack test bank, submits test OTP `123456`, confirms the salary deposit, and automatically executes active split rules.',
        '4. Alternatively, use `mode: "checkout"`, complete payment on `authorizationUrl`, and call `POST /api/v1/admin/pay-ins/{reference}/verify` (or trigger Paystack webhook).',
      ].join('\n'),
    },
    servers: [{ url: serverUrl }],
  });
}
