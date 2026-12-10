import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import {
  BENEFICIARY_CATEGORIES,
  SUPPORTED_COUNTRY_CODES,
  WALLET_ACCENT_COLORS,
  WALLET_CATEGORIES,
} from '../../config/countries.js';

extendZodWithOpenApi(z);

export const TRANSACTION_TYPES = [
  'SALARY_RECEIPT',
  'WALLET_ALLOCATION',
  'BENEFICIARY_TRANSFER',
  'WALLET_TO_SALARY',
  'REVERSAL',
] as const;

export const TRANSACTION_STATUSES = [
  'PENDING',
  'UNCERTAIN',
  'RETRYING',
  'SUCCESS',
  'FAILED',
  'REVERSED',
] as const;

export const KYC_OVERALL_STATUSES = [
  'NOT_STARTED',
  'IN_PROGRESS',
  'PENDING_REVIEW',
  'ACTION_REQUIRED',
  'APPROVED',
  'REJECTED',
  'REVERIFICATION_REQUIRED',
] as const;

export const idempotencyHeaderSchema = z.object({
  'Idempotency-Key': z.string().trim().min(1).openapi({
    example: 'idem-001',
    description:
      'Required unique client-generated key. Retrying with the same key and body replays the original response instead of executing a duplicate transfer.',
  }),
});

export const uuidParamSchema = z.object({
  id: z.string().uuid().openapi({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'UUID identifier of the target resource',
  }),
});

export const referenceParamSchema = z.object({
  reference: z.string().trim().min(1).openapi({
    example: 'ADMPAY-M4X9P-A1B2C3D4',
    description: 'Provider payment reference returned by POST /api/v1/admin/pay-ins',
  }),
});

export const metaBanksQuerySchema = z.object({
  country: z.enum(SUPPORTED_COUNTRY_CODES).default('NG').openapi({
    example: 'NG',
    description: 'ISO 3166-1 alpha-2 country code for bank directory lookup',
  }),
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1).openapi({
    example: 1,
    description: '1-based page number',
  }),
  limit: z.coerce.number().int().min(1).max(100).default(20).openapi({
    example: 20,
    description: 'Items per page (1-100)',
  }),
});

export const minorAmountStringSchema = z
  .string()
  .regex(/^\d+$/, 'Must be a non-negative integer minor-unit string')
  .transform((s) => BigInt(s))
  .openapi({
    type: 'string',
    pattern: '^\\d+$',
    example: '5000000',
    description: 'Non-negative integer in minor currency units (for NGN, 100 kobo = 1 NGN, so 5000000 = 50,000.00 NGN)',
  });

export const positiveMinorAmountSchema = z
  .string()
  .regex(/^[1-9]\d*$/, 'Must be a positive integer minor-unit string')
  .transform((s) => BigInt(s))
  .openapi({
    type: 'string',
    pattern: '^[1-9]\\d*$',
    example: '5000000',
    description: 'Positive integer in minor currency units (for NGN, 100 kobo = 1 NGN, so 5000000 = 50,000.00 NGN)',
  });

// Auth
export const registerSchema = z
  .object({
    firstName: z.string().trim().min(1).max(100).openapi({
      example: 'Ada',
      description: 'User given name (used for KYC name matching and email personalization)',
    }),
    lastName: z.string().trim().min(1).max(100).openapi({
      example: 'Okafor',
      description: 'User family name',
    }),
    email: z.string().trim().email().openapi({
      example: 'ada@example.com',
      description: 'Unique login email; receives the 6-digit email verification OTP',
    }),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(128)
      .regex(/[A-Z]/, 'Password must include an uppercase letter')
      .regex(/[a-z]/, 'Password must include a lowercase letter')
      .regex(/\d/, 'Password must include a digit')
      .openapi({
        example: 'StrongPass123',
        description: 'Password (8-128 chars; must contain uppercase, lowercase, and at least one digit)',
      }),
    confirmPassword: z.string().openapi({
      example: 'StrongPass123',
      description: 'Must match password exactly',
    }),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Password and confirmPassword must match',
    path: ['confirmPassword'],
  });

export const verifyEmailSchema = z.object({
  email: z.string().trim().email().openapi({
    example: 'ada@example.com',
    description: 'Registered user email address',
  }),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Verification code must be 6 digits')
    .openapi({
      example: '123456',
      description: '6-digit verification OTP sent via email (or printed to server logs when EMAIL_PROVIDER=console)',
    }),
});

export const resendVerificationSchema = z.object({
  email: z.string().trim().email().openapi({
    example: 'ada@example.com',
    description: 'Registered unverified user email address',
  }),
});

export const loginSchema = z.object({
  email: z.string().trim().email().openapi({
    example: 'ada@example.com',
    description: 'Account email address',
  }),
  password: z.string().min(1).openapi({
    example: 'StrongPass123',
    description: 'Account password',
  }),
  deviceLabel: z.string().trim().max(120).optional().openapi({
    example: 'Scalar Docs Browser',
    description: 'Optional human-readable device name shown in GET /api/v1/auth/sessions',
  }),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(10).openapi({
    example: 'opaque-refresh-token',
    description: 'Rotating refresh token issued by login or previous refresh call',
  }),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email().openapi({
    example: 'ada@example.com',
    description: 'Email address associated with the account',
  }),
});

export const resetPasswordSchema = z
  .object({
    email: z.string().trim().email().openapi({ example: 'ada@example.com' }),
    code: z.string().trim().regex(/^\d{6}$/).openapi({
      example: '123456',
      description: '6-digit reset OTP received by email',
    }),
    newPassword: z
      .string()
      .min(8)
      .max(128)
      .regex(/[A-Z]/)
      .regex(/[a-z]/)
      .regex(/\d/)
      .openapi({ example: 'NewStrongPass123', description: 'New password meeting strength rules' }),
    confirmNewPassword: z.string().openapi({ example: 'NewStrongPass123' }),
  })
  .refine((d) => d.newPassword === d.confirmNewPassword, {
    message: 'Passwords must match',
    path: ['confirmNewPassword'],
  });

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).openapi({ example: 'StrongPass123' }),
    newPassword: z
      .string()
      .min(8)
      .max(128)
      .regex(/[A-Z]/)
      .regex(/[a-z]/)
      .regex(/\d/)
      .openapi({ example: 'NewStrongPass123' }),
    confirmNewPassword: z.string().openapi({ example: 'NewStrongPass123' }),
  })
  .refine((d) => d.newPassword === d.confirmNewPassword, {
    message: 'Passwords must match',
    path: ['confirmNewPassword'],
  });

// Profile & Settings
export const updateProfileSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional().openapi({ example: 'Ada' }),
  lastName: z.string().trim().min(1).max(100).optional().openapi({ example: 'Okafor' }),
  countryCode: z.enum(SUPPORTED_COUNTRY_CODES).optional().openapi({
    example: 'NG',
    description: 'Supported ISO 3166-1 alpha-2 country code. Updates user currency automatically (e.g. NG -> NGN). Required before KYC.',
  }),
  phoneNumber: z.string().trim().min(7).max(25).optional().openapi({
    example: '+2348034567890',
    description: 'E.164 phone number validated against countryCode (required before KYC and DVA provisioning)',
  }),
  preferredLanguage: z.string().trim().min(2).max(16).optional().openapi({
    example: 'en',
    description: 'Preferred locale/language code (defaults to en)',
  }),
  theme: z.enum(['light', 'dark', 'system']).optional().openapi({
    example: 'light',
    description: 'Client UI theme preference stored on user profile',
  }),
  avatarUrl: z.string().url().nullable().optional().openapi({
    example: 'https://cdn.example.com/avatars/ada.png',
    description: 'External HTTPS image URL for user avatar, or null to clear',
  }),
  currentPassword: z.string().optional().openapi({
    description: 'Required only when changing countryCode or phoneNumber after KYC is already APPROVED (triggers REVERIFICATION_REQUIRED)',
  }),
});

export const updateSalaryScheduleSchema = z.object({
  expectedSalaryDay: z.number().int().min(1).max(31).openapi({
    example: 25,
    description: 'Expected monthly payday (1-31; clamped to month end in shorter months). Used for reminders only; deposits trigger splits automatically.',
  }),
  timezone: z.string().trim().min(2).max(64).optional().openapi({
    example: 'Africa/Lagos',
    description: 'IANA timezone identifier (e.g. Africa/Lagos, America/New_York, Europe/London)',
  }),
});

export const updateNotificationPrefsSchema = z.object({
  emailEnabled: z.boolean().optional().openapi({
    example: true,
    description: 'Master toggle for transactional email delivery (security/OTP emails always send)',
  }),
  pushEnabled: z.boolean().optional().openapi({ example: false, description: 'Stored preference for client push alerts' }),
  smsEnabled: z.boolean().optional().openapi({ example: false, description: 'Stored preference for SMS alerts' }),
  salaryReceived: z.boolean().optional().openapi({ example: true, description: 'Notify when salary deposit confirms' }),
  disbursementReceipt: z.boolean().optional().openapi({ example: true, description: 'Email receipt on beneficiary payout settlement' }),
  splitExecutedSummary: z.boolean().optional().openapi({ example: true, description: 'Notify with split execution summary breakdown' }),
  insufficientFundsAlert: z.boolean().optional().openapi({ example: true, description: 'Notify if any rule is skipped for insufficient funds' }),
  upcomingExpectedSalary: z.boolean().optional().openapi({ example: true, description: 'Reminder email 2 days before expectedSalaryDay' }),
  monthlySplitSummary: z.boolean().optional().openapi({ example: true, description: 'Monthly summary email sent on the 1st' }),
});

export const closeAccountSchema = z.object({
  currentPassword: z.string().min(1).openapi({
    example: 'StrongPass123',
    description: 'Current password required to confirm irreversible account closure (balances must be zero)',
  }),
});

// Fees Quote
export const feeQuoteSchema = z.object({
  flow: z
    .enum([
      'PAY_IN_DVA',
      'PAY_IN_CHECKOUT',
      'BENEFICIARY_PAYOUT',
      'WALLET_ALLOCATION',
      'WALLET_TO_SALARY',
    ])
    .openapi({
      example: 'BENEFICIARY_PAYOUT',
      description: 'Transaction flow to quote fees for',
    }),
  amountMinor: positiveMinorAmountSchema,
});

// KYC
export const submitKycIdentitySchema = z.object({
  method: z.enum(['BVN', 'NIN', 'PASSPORT', 'DRIVERS_LICENSE', 'NATIONAL_ID']).openapi({
    example: 'BVN',
    description: 'Identity document type. Nigeria (NG) accepts BVN or NIN via Dojah; US/GB accept PASSPORT or DRIVERS_LICENSE; GH accepts NATIONAL_ID or PASSPORT.',
  }),
  identifier: z.string().trim().min(5).max(32).openapi({
    example: '22234918239',
    description: '11-digit Dojah sandbox BVN/NIN (Nigeria) or government document ID. Encrypted with AES-256-GCM at rest.',
  }),
  dateOfBirth: z.string().trim().optional().openapi({
    example: '1996-05-14',
    description: 'Optional ISO date of birth (YYYY-MM-DD)',
  }),
});

export const verifyKycCodeSchema = z.object({
  code: z.string().trim().min(4).max(12).openapi({
    example: '123456',
    description: 'Challenge OTP code when identityStatus is ACTION_REQUIRED',
  }),
});

export const submitKycLivenessSchema = z.object({
  selfieBase64OrUrl: z.string().trim().min(10).openapi({
    example: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD...',
    description: 'Base64 data URI (max 2MB JSON payload) or HTTPS image URL sent directly to Dojah liveness check (never saved to disk)',
  }),
});

// Wallets
export const createWalletSchema = z.object({
  name: z.string().trim().min(1).max(120).openapi({
    example: 'Savings Vault',
    description: 'Display name of the internal savings wallet',
  }),
  category: z.enum(WALLET_CATEGORIES as [string, ...string[]]).openapi({
    example: 'SAVINGS',
    description: 'Purpose category for analytics grouping',
  }),
  targetAmountMinor: positiveMinorAmountSchema.nullable().optional().openapi({
    example: '200000000',
    description: 'Optional savings goal in minor units (e.g. 200000000 = 2,000,000.00 NGN) or null',
  }),
  accentColor: z.enum(WALLET_ACCENT_COLORS).optional().openapi({
    example: 'green',
    description: 'UI accent color token for the wallet card (defaults to green)',
  }),
  description: z.string().trim().max(500).optional().openapi({
    example: 'Emergency and house rent buffer',
    description: 'Optional note describing the wallet goal',
  }),
});

export const updateWalletSchema = z.object({
  name: z.string().trim().min(1).max(120).optional().openapi({ example: 'Emergency Fund' }),
  category: z.enum(WALLET_CATEGORIES as [string, ...string[]]).optional().openapi({ example: 'EMERGENCY' }),
  targetAmountMinor: positiveMinorAmountSchema.nullable().optional().openapi({ example: '150000000' }),
  accentColor: z.enum(WALLET_ACCENT_COLORS).optional().openapi({
    example: 'blue',
    description: 'UI accent color token for the wallet card',
  }),
  description: z.string().trim().max(500).nullable().optional().openapi({ example: '6-month runway target' }),
});

export const walletMoveQuoteQuerySchema = z.object({
  amountMinor: positiveMinorAmountSchema,
});

export const walletMoveBodySchema = z.object({
  amountMinor: positiveMinorAmountSchema,
});

export const walletTxQuerySchema = paginationQuerySchema.extend({
  direction: z.enum(['all', 'in', 'out']).default('all').openapi({
    example: 'all',
    description: 'Filter wallet ledger movements by credit (in), debit (out), or all',
  }),
  q: z.string().optional().openapi({
    example: 'rent',
    description: 'Case-insensitive search across reference or description',
  }),
});

// Beneficiaries
export const lookupBeneficiarySchema = z.object({
  bankCode: z.string().trim().min(2).max(16).openapi({
    example: '057',
    description: 'Bank code from GET /api/v1/meta/banks (e.g. 057 for Zenith Bank in Paystack NG)',
  }),
  accountNumber: z
    .string()
    .trim()
    .regex(/^\d{10}$/, 'Account number must be 10 digits')
    .openapi({ example: '1000000001', description: '10-digit NUBAN bank account number' }),
});

export const createBeneficiarySchema = z.object({
  name: z.string().trim().min(1).max(120).openapi({
    example: 'Mom',
    description: 'Nickname or label shown on split rules and receipts',
  }),
  category: z.enum(BENEFICIARY_CATEGORIES as [string, ...string[]]).openapi({
    example: 'FAMILY',
    description: 'Beneficiary classification for reporting',
  }),
  bankCode: z.string().trim().min(2).max(16).openapi({
    example: '057',
    description: 'Bank code from GET /api/v1/meta/banks',
  }),
  bankName: z.string().trim().min(1).max(120).optional().openapi({
    example: 'Zenith Bank',
    description: 'Optional display bank name (resolved automatically from Paystack bank list if omitted)',
  }),
  accountNumber: z
    .string()
    .trim()
    .regex(/^\d{10}$/, 'Account number must be 10 digits')
    .openapi({
      example: '1000000001',
      description: '10-digit NUBAN account number; verified via Paystack and encrypted with AES-256-GCM at rest',
    }),
  narration: z.string().trim().max(200).optional().openapi({
    example: 'Monthly family support',
    description: 'Default transfer narration attached to outbound payouts',
  }),
});

export const updateBeneficiarySchema = z.object({
  name: z.string().trim().min(1).max(120).optional().openapi({ example: 'Mom' }),
  category: z.enum(BENEFICIARY_CATEGORIES as [string, ...string[]]).optional().openapi({ example: 'FAMILY' }),
  bankCode: z.string().trim().min(2).max(16).optional().openapi({ example: '057' }),
  accountNumber: z.string().trim().regex(/^\d{10}$/).optional().openapi({ example: '1000000001' }),
  narration: z.string().trim().max(200).nullable().optional().openapi({ example: 'Monthly allowance' }),
});

// Split Rules
export const listSplitRulesQuerySchema = z.object({
  status: z.enum(['all', 'active', 'paused', 'draft']).default('all').openapi({
    example: 'all',
    description: 'Filter rules by lifecycle state',
  }),
  q: z.string().optional().openapi({
    example: 'savings',
    description: 'Search by rule name',
  }),
});

export const createSplitRuleSchema = z.object({
  ruleName: z.string().trim().min(1).max(120).openapi({
    example: 'Save 20% to Vault',
    description: 'Descriptive label for the split rule (created in DRAFT status until activated)',
  }),
  destinationType: z.enum(['WALLET', 'BENEFICIARY']).openapi({
    example: 'WALLET',
    description: 'Whether funds route to an internal Wallet or external Beneficiary bank account (one non-archived rule per destination)',
  }),
  destinationId: z.string().uuid().openapi({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'UUID of the target Wallet or Beneficiary owned by the user',
  }),
  allocationMethod: z.enum(['FIXED', 'PERCENTAGE']).openapi({
    example: 'PERCENTAGE',
    description: 'FIXED allocates an exact minor-unit amount; PERCENTAGE evaluates basis points against the original confirmed salary',
  }),
  allocationValue: positiveMinorAmountSchema.openapi({
    type: 'string',
    pattern: '^[1-9]\\d*$',
    example: '2000',
    description: 'Minor units (kobo) for FIXED rules, or basis points (1-10000, where 2000 = 20.00%) for PERCENTAGE rules',
  }),
  priority: z.number().int().min(1).max(10).openapi({
    example: 1,
    description: 'Execution priority (1 executes first, max 10). Rules that exceed remaining funds are skipped all-or-nothing.',
  }),
});

export const updateSplitRuleSchema = z.object({
  ruleName: z.string().trim().min(1).max(120).optional().openapi({ example: 'Save 25% to Vault' }),
  allocationMethod: z.enum(['FIXED', 'PERCENTAGE']).optional().openapi({ example: 'PERCENTAGE' }),
  allocationValue: positiveMinorAmountSchema.optional().openapi({
    type: 'string',
    pattern: '^[1-9]\\d*$',
    example: '2500',
    description: 'Minor units (kobo) for FIXED rules, or basis points (1-10000) for PERCENTAGE rules',
  }),
  priority: z.number().int().min(1).max(10).optional().openapi({ example: 2 }),
});

// Dashboard & Transactions
export const dashboardQuerySchema = z.object({
  period: z.enum(['month', '30d', 'all']).default('month').openapi({
    example: 'month',
    description: 'Aggregation window for summary totals',
  }),
});

export const listTransactionsQuerySchema = paginationQuerySchema.extend({
  type: z.enum(TRANSACTION_TYPES).optional().openapi({
    example: 'BENEFICIARY_TRANSFER',
    description: 'Filter by ledger/payment transaction type',
  }),
  status: z.enum(TRANSACTION_STATUSES).optional().openapi({
    example: 'SUCCESS',
    description: 'Filter by settlement status',
  }),
  walletId: z.string().uuid().optional().openapi({ description: 'Filter transactions involving a specific Wallet UUID' }),
  beneficiaryId: z.string().uuid().optional().openapi({ description: 'Filter payouts sent to a specific Beneficiary UUID' }),
  from: z.coerce.date().optional().openapi({
    example: '2026-01-01T00:00:00Z',
    description: 'Inclusive ISO-8601 start timestamp',
  }),
  to: z.coerce.date().optional().openapi({
    example: '2026-12-31T23:59:59Z',
    description: 'Inclusive ISO-8601 end timestamp',
  }),
  q: z.string().optional().openapi({
    example: 'vault',
    description: 'Search by reference, providerReference, or description',
  }),
});

export const receiptQuerySchema = z.object({
  format: z.enum(['json', 'pdf']).default('json').openapi({
    example: 'pdf',
    description: 'Output format; pdf streams an on-demand binary PDF receipt (available only when status is SUCCESS)',
  }),
});

export const statementQuerySchema = z.object({
  from: z.coerce.date().openapi({
    example: '2026-01-01',
    description: 'Statement window start date (ISO-8601)',
  }),
  to: z.coerce.date().openapi({
    example: '2026-12-31',
    description: 'Statement window end date (ISO-8601)',
  }),
  format: z.enum(['csv', 'pdf']).default('csv').openapi({
    example: 'csv',
    description: 'Export format generated on the fly from ledger entries',
  }),
});

export const notificationsQuerySchema = paginationQuerySchema.extend({
  unreadOnly: z
    .enum(['true', 'false'])
    .optional()
    .openapi({ example: 'true', description: 'When true, returns only unread in-app notifications' })
    .transform((v) => v === 'true'),
});

// Admin
export const adminUsersQuerySchema = paginationQuerySchema.extend({
  q: z.string().optional().openapi({
    example: 'ada',
    description: 'Search by user name, email, or displayId',
  }),
  kycStatus: z.enum(KYC_OVERALL_STATUSES).optional().openapi({
    example: 'APPROVED',
    description: 'Filter users by KYC verification status',
  }),
  eligibleForPayIn: z
    .enum(['true', 'false'])
    .optional()
    .openapi({
      example: 'true',
      description: 'When true, returns only users with APPROVED KYC and a PROVISIONED salary account',
    })
    .transform((v) => (v === undefined ? undefined : v === 'true')),
});

export const adminSalaryTxQuerySchema = paginationQuerySchema.extend({
  userId: z.string().uuid().optional().openapi({ description: 'Filter by customer UUID' }),
  from: z.coerce.date().optional().openapi({ example: '2026-01-01', description: 'Start date (ISO-8601)' }),
  to: z.coerce.date().optional().openapi({ example: '2026-12-31', description: 'End date (ISO-8601)' }),
});

export const adminPayInPreviewSchema = z.object({
  targetUserId: z.string().uuid().openapi({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'Customer user UUID (find via GET /api/v1/admin/users)',
  }),
  targetSalaryMinor: positiveMinorAmountSchema,
});

export const adminPayInCreateSchema = z.object({
  targetUserId: z.string().uuid().openapi({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'Customer UUID; must have KYC APPROVED and DVA PROVISIONED (check GET /api/v1/admin/users)',
  }),
  targetSalaryMinor: positiveMinorAmountSchema,
  mode: z.enum(['sandbox_bank_charge', 'checkout']).default('sandbox_bank_charge').openapi({
    example: 'sandbox_bank_charge',
    description:
      'sandbox_bank_charge runs Paystack test bank /charge + OTP 123456 and settles immediately when Paystack returns success; checkout returns an authorizationUrl to complete in browser before calling /verify.',
  }),
});

export const adminProfileUpdateSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional().openapi({ example: 'PaySplit' }),
  lastName: z.string().trim().min(1).max(100).optional().openapi({ example: 'Admin' }),
  phoneNumber: z.string().trim().min(7).max(25).optional().openapi({ example: '+2348034567890' }),
});

export const adminReconcileSchema = z.object({
  from: z.coerce.date().optional().openapi({
    example: '2026-12-01T00:00:00Z',
    description: 'Optional reconciliation start timestamp (defaults to 30 days before `to`)',
  }),
  to: z.coerce.date().optional().openapi({
    example: '2026-12-10T23:59:59Z',
    description: 'Optional reconciliation end timestamp (defaults to current time)',
  }),
});
