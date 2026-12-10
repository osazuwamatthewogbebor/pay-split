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

export const uuidParamSchema = z.object({
  id: z.string().uuid().openapi({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'Resource UUID',
  }),
});

export const referenceParamSchema = z.object({
  reference: z.string().trim().min(1).openapi({
    example: 'PSK_PAYIN_1733800000',
    description: 'Paystack transaction reference',
  }),
});

export const metaBanksQuerySchema = z.object({
  country: z.enum(SUPPORTED_COUNTRY_CODES).default('NG').openapi({
    example: 'NG',
    description: 'ISO 3166-1 alpha-2 country code',
  }),
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1).openapi({ example: 1 }),
  limit: z.coerce.number().int().min(1).max(100).default(20).openapi({ example: 20 }),
});

export const minorAmountStringSchema = z
  .string()
  .regex(/^\d+$/, 'Must be a non-negative integer minor-unit string')
  .transform((s) => BigInt(s))
  .openapi({
    type: 'string',
    pattern: '^\\d+$',
    example: '5000000',
    description: 'Non-negative integer minor units (e.g. kobo for NGN)',
  });

export const positiveMinorAmountSchema = z
  .string()
  .regex(/^[1-9]\d*$/, 'Must be a positive integer minor-unit string')
  .transform((s) => BigInt(s))
  .openapi({
    type: 'string',
    pattern: '^[1-9]\\d*$',
    example: '5000000',
    description: 'Positive integer minor units (e.g. 5000000 = 50,000.00 NGN)',
  });

// Auth
export const registerSchema = z
  .object({
    firstName: z.string().trim().min(1).max(100).openapi({ example: 'Ada' }),
    lastName: z.string().trim().min(1).max(100).openapi({ example: 'Okafor' }),
    email: z.string().trim().email().openapi({ example: 'ada@example.com' }),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(128)
      .regex(/[A-Z]/, 'Password must include an uppercase letter')
      .regex(/[a-z]/, 'Password must include a lowercase letter')
      .regex(/\d/, 'Password must include a digit')
      .openapi({ example: 'StrongPass123', description: 'Min 8 chars with upper, lower, and digit' }),
    confirmPassword: z.string().openapi({ example: 'StrongPass123' }),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Password and confirmPassword must match',
    path: ['confirmPassword'],
  });

export const verifyEmailSchema = z.object({
  email: z.string().trim().email().openapi({ example: 'ada@example.com' }),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Verification code must be 6 digits')
    .openapi({ example: '123456', description: '6-digit email OTP code' }),
});

export const resendVerificationSchema = z.object({
  email: z.string().trim().email().openapi({ example: 'ada@example.com' }),
});

export const loginSchema = z.object({
  email: z.string().trim().email().openapi({ example: 'ada@example.com' }),
  password: z.string().min(1).openapi({ example: 'StrongPass123' }),
  deviceLabel: z.string().trim().max(120).optional().openapi({ example: 'Web Browser' }),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(10).openapi({ example: 'opaque-refresh-token' }),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email().openapi({ example: 'ada@example.com' }),
});

export const resetPasswordSchema = z
  .object({
    email: z.string().trim().email().openapi({ example: 'ada@example.com' }),
    code: z.string().trim().regex(/^\d{6}$/).openapi({ example: '123456' }),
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
    description: 'Supported ISO 3166-1 alpha-2 country code',
  }),
  phoneNumber: z.string().trim().min(7).max(25).optional().openapi({
    example: '+2348034567890',
    description: 'E.164 phone number matching countryCode (e.g. +2348034567890 for NG)',
  }),
  preferredLanguage: z.string().trim().min(2).max(16).optional().openapi({
    example: 'en',
    description: 'Preferred UI/email language code (e.g. en)',
  }),
  theme: z.enum(['light', 'dark', 'system']).optional().openapi({ example: 'light' }),
  avatarUrl: z.string().url().nullable().optional().openapi({
    example: 'https://cdn.example.com/avatars/ada.png',
    description: 'External HTTPS image URL or null to clear',
  }),
  currentPassword: z.string().optional().openapi({
    description: 'Required when changing sensitive profile fields such as country or phone after setup',
  }),
});

export const updateSalaryScheduleSchema = z.object({
  expectedSalaryDay: z.number().int().min(1).max(31).openapi({
    example: 25,
    description: 'Expected monthly salary day of month (1-31; clamped to month end in shorter months)',
  }),
  timezone: z.string().trim().min(2).max(64).optional().openapi({
    example: 'Africa/Lagos',
    description: 'IANA timezone identifier (e.g. Africa/Lagos, America/New_York, Europe/London)',
  }),
});

export const updateNotificationPrefsSchema = z.object({
  emailEnabled: z.boolean().optional().openapi({ example: true }),
  pushEnabled: z.boolean().optional().openapi({ example: false }),
  smsEnabled: z.boolean().optional().openapi({ example: false }),
  salaryReceived: z.boolean().optional().openapi({ example: true }),
  disbursementReceipt: z.boolean().optional().openapi({ example: true }),
  splitExecutedSummary: z.boolean().optional().openapi({ example: true }),
  insufficientFundsAlert: z.boolean().optional().openapi({ example: true }),
  upcomingExpectedSalary: z.boolean().optional().openapi({ example: true }),
  monthlySplitSummary: z.boolean().optional().openapi({ example: true }),
});

export const closeAccountSchema = z.object({
  currentPassword: z.string().min(1).openapi({ example: 'StrongPass123' }),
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
    .openapi({ example: 'BENEFICIARY_PAYOUT' }),
  amountMinor: positiveMinorAmountSchema,
});

// KYC
export const submitKycIdentitySchema = z.object({
  method: z.enum(['BVN', 'NIN', 'PASSPORT', 'DRIVERS_LICENSE', 'NATIONAL_ID']).openapi({
    example: 'BVN',
    description: 'NG supports BVN or NIN; US/GB support PASSPORT or DRIVERS_LICENSE; GH supports NATIONAL_ID or PASSPORT',
  }),
  identifier: z.string().trim().min(5).max(32).openapi({
    example: '22234918239',
    description: '11-digit BVN/NIN for Nigeria or government ID number',
  }),
  dateOfBirth: z.string().trim().optional().openapi({
    example: '1996-05-14',
    description: 'Optional ISO date of birth (YYYY-MM-DD)',
  }),
});

export const verifyKycCodeSchema = z.object({
  code: z.string().trim().min(4).max(12).openapi({ example: '123456' }),
});

export const submitKycLivenessSchema = z.object({
  selfieBase64OrUrl: z.string().trim().min(10).openapi({
    example: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD...',
    description: 'Base64 data URI or HTTPS image URL for biometric liveness verification',
  }),
});

// Wallets
export const createWalletSchema = z.object({
  name: z.string().trim().min(1).max(120).openapi({ example: 'Savings Vault' }),
  category: z.enum(WALLET_CATEGORIES as [string, ...string[]]).openapi({ example: 'SAVINGS' }),
  targetAmountMinor: positiveMinorAmountSchema.nullable().optional().openapi({
    example: '200000000',
    description: 'Optional savings goal in minor units (e.g. 200000000 = 2,000,000.00 NGN) or null',
  }),
  accentColor: z.enum(WALLET_ACCENT_COLORS).optional().openapi({
    example: 'green',
    description: 'Wallet card accent color token (defaults to green)',
  }),
  description: z.string().trim().max(500).optional().openapi({ example: 'Emergency and house rent buffer' }),
});

export const updateWalletSchema = z.object({
  name: z.string().trim().min(1).max(120).optional().openapi({ example: 'Emergency Fund' }),
  category: z.enum(WALLET_CATEGORIES as [string, ...string[]]).optional().openapi({ example: 'EMERGENCY' }),
  targetAmountMinor: positiveMinorAmountSchema.nullable().optional().openapi({ example: '150000000' }),
  accentColor: z.enum(WALLET_ACCENT_COLORS).optional().openapi({
    example: 'blue',
    description: 'Wallet card accent color token',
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
  direction: z.enum(['all', 'in', 'out']).default('all').openapi({ example: 'all' }),
  q: z.string().optional().openapi({ example: 'rent' }),
});

// Beneficiaries
export const lookupBeneficiarySchema = z.object({
  bankCode: z.string().trim().min(2).max(16).openapi({
    example: '057',
    description: 'Bank code from GET /api/v1/meta/banks (e.g. 057 for Zenith Bank)',
  }),
  accountNumber: z
    .string()
    .trim()
    .regex(/^\d{10}$/, 'Account number must be 10 digits')
    .openapi({ example: '1000000001', description: '10-digit NUBAN bank account number' }),
});

export const createBeneficiarySchema = z.object({
  name: z.string().trim().min(1).max(120).openapi({ example: 'Mom' }),
  category: z.enum(BENEFICIARY_CATEGORIES as [string, ...string[]]).openapi({ example: 'FAMILY' }),
  bankCode: z.string().trim().min(2).max(16).openapi({
    example: '057',
    description: 'Bank code from GET /api/v1/meta/banks',
  }),
  bankName: z.string().trim().min(1).max(120).optional().openapi({ example: 'Zenith Bank' }),
  accountNumber: z
    .string()
    .trim()
    .regex(/^\d{10}$/, 'Account number must be 10 digits')
    .openapi({ example: '1000000001' }),
  narration: z.string().trim().max(200).optional().openapi({ example: 'Monthly family support' }),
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
  status: z.enum(['all', 'active', 'paused', 'draft']).default('all').openapi({ example: 'all' }),
  q: z.string().optional().openapi({ example: 'savings' }),
});

export const createSplitRuleSchema = z.object({
  ruleName: z.string().trim().min(1).max(120).openapi({ example: 'Save 20% to Vault' }),
  destinationType: z.enum(['WALLET', 'BENEFICIARY']).openapi({ example: 'WALLET' }),
  destinationId: z.string().uuid().openapi({ example: '550e8400-e29b-41d4-a716-446655440000' }),
  allocationMethod: z.enum(['FIXED', 'PERCENTAGE']).openapi({ example: 'PERCENTAGE' }),
  allocationValue: positiveMinorAmountSchema.openapi({
    type: 'string',
    pattern: '^[1-9]\\d*$',
    example: '2000',
    description: 'Minor units for FIXED rules, or basis points (1-10000, where 2000 = 20.00%) for PERCENTAGE rules',
  }),
  priority: z.number().int().min(1).max(10).openapi({
    example: 1,
    description: 'Execution priority order (1 runs first, max 10)',
  }),
});

export const updateSplitRuleSchema = z.object({
  ruleName: z.string().trim().min(1).max(120).optional().openapi({ example: 'Save 25% to Vault' }),
  allocationMethod: z.enum(['FIXED', 'PERCENTAGE']).optional().openapi({ example: 'PERCENTAGE' }),
  allocationValue: positiveMinorAmountSchema.optional().openapi({
    type: 'string',
    pattern: '^[1-9]\\d*$',
    example: '2500',
    description: 'Minor units for FIXED rules, or basis points (1-10000) for PERCENTAGE rules',
  }),
  priority: z.number().int().min(1).max(10).optional().openapi({ example: 2 }),
});

// Dashboard & Transactions
export const dashboardQuerySchema = z.object({
  period: z.enum(['month', '30d', 'all']).default('month').openapi({ example: 'month' }),
});

export const listTransactionsQuerySchema = paginationQuerySchema.extend({
  type: z.enum(TRANSACTION_TYPES).optional().openapi({ example: 'BENEFICIARY_TRANSFER' }),
  status: z.enum(TRANSACTION_STATUSES).optional().openapi({ example: 'SUCCESS' }),
  walletId: z.string().uuid().optional(),
  beneficiaryId: z.string().uuid().optional(),
  from: z.coerce.date().optional().openapi({ example: '2026-01-01T00:00:00Z' }),
  to: z.coerce.date().optional().openapi({ example: '2026-12-31T23:59:59Z' }),
  q: z.string().optional().openapi({ example: 'vault' }),
});

export const receiptQuerySchema = z.object({
  format: z.enum(['json', 'pdf']).default('json').openapi({ example: 'pdf' }),
});

export const statementQuerySchema = z.object({
  from: z.coerce.date().openapi({ example: '2026-01-01' }),
  to: z.coerce.date().openapi({ example: '2026-12-31' }),
  format: z.enum(['csv', 'pdf']).default('csv').openapi({ example: 'csv' }),
});

export const notificationsQuerySchema = paginationQuerySchema.extend({
  unreadOnly: z
    .enum(['true', 'false'])
    .optional()
    .openapi({ example: 'true' })
    .transform((v) => v === 'true'),
});

// Admin
export const adminUsersQuerySchema = paginationQuerySchema.extend({
  q: z.string().optional().openapi({ example: 'ada' }),
  kycStatus: z.enum(KYC_OVERALL_STATUSES).optional().openapi({ example: 'APPROVED' }),
  eligibleForPayIn: z
    .enum(['true', 'false'])
    .optional()
    .openapi({ example: 'true' })
    .transform((v) => (v === undefined ? undefined : v === 'true')),
});

export const adminSalaryTxQuerySchema = paginationQuerySchema.extend({
  userId: z.string().uuid().optional(),
  from: z.coerce.date().optional().openapi({ example: '2026-01-01' }),
  to: z.coerce.date().optional().openapi({ example: '2026-12-31' }),
});

export const adminPayInPreviewSchema = z.object({
  targetUserId: z.string().uuid().openapi({ example: '550e8400-e29b-41d4-a716-446655440000' }),
  targetSalaryMinor: positiveMinorAmountSchema,
});

export const adminPayInCreateSchema = z.object({
  targetUserId: z.string().uuid().openapi({ example: '550e8400-e29b-41d4-a716-446655440000' }),
  targetSalaryMinor: positiveMinorAmountSchema,
  mode: z.enum(['sandbox_bank_charge', 'checkout']).default('sandbox_bank_charge').openapi({
    example: 'sandbox_bank_charge',
    description: 'sandbox_bank_charge simulates a Paystack test bank payment; checkout returns a Paystack hosted URL',
  }),
});

export const adminProfileUpdateSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional().openapi({ example: 'PaySplit' }),
  lastName: z.string().trim().min(1).max(100).optional().openapi({ example: 'Admin' }),
  phoneNumber: z.string().trim().min(7).max(25).optional().openapi({ example: '+2348034567890' }),
});

export const adminReconcileSchema = z.object({
  from: z.coerce.date().optional().openapi({ example: '2026-12-01T00:00:00Z' }),
  to: z.coerce.date().optional().openapi({ example: '2026-12-10T23:59:59Z' }),
});
