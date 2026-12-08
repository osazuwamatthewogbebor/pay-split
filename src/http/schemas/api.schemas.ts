import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { BENEFICIARY_CATEGORIES, WALLET_CATEGORIES } from '../../config/countries.js';

extendZodWithOpenApi(z);

export const uuidParamSchema = z.object({
  id: z.string().uuid(),
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const minorAmountStringSchema = z
  .string()
  .regex(/^\d+$/, 'Must be a non-negative integer minor-unit string')
  .transform((s) => BigInt(s));

export const positiveMinorAmountSchema = z
  .string()
  .regex(/^[1-9]\d*$/, 'Must be a positive integer minor-unit string')
  .transform((s) => BigInt(s));

// Auth
export const registerSchema = z
  .object({
    firstName: z.string().trim().min(1).max(100),
    lastName: z.string().trim().min(1).max(100),
    email: z.string().trim().email(),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(128)
      .regex(/[A-Z]/, 'Password must include an uppercase letter')
      .regex(/[a-z]/, 'Password must include a lowercase letter')
      .regex(/\d/, 'Password must include a digit'),
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Password and confirmPassword must match',
    path: ['confirmPassword'],
  });

export const verifyEmailSchema = z.object({
  email: z.string().trim().email(),
  code: z.string().trim().regex(/^\d{6}$/, 'Verification code must be 6 digits'),
});

export const resendVerificationSchema = z.object({
  email: z.string().trim().email(),
});

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
  deviceLabel: z.string().trim().max(120).optional(),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(10),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email(),
});

export const resetPasswordSchema = z
  .object({
    email: z.string().trim().email(),
    code: z.string().trim().regex(/^\d{6}$/),
    newPassword: z
      .string()
      .min(8)
      .max(128)
      .regex(/[A-Z]/)
      .regex(/[a-z]/)
      .regex(/\d/),
    confirmNewPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmNewPassword, {
    message: 'Passwords must match',
    path: ['confirmNewPassword'],
  });

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1),
    newPassword: z
      .string()
      .min(8)
      .max(128)
      .regex(/[A-Z]/)
      .regex(/[a-z]/)
      .regex(/\d/),
    confirmNewPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmNewPassword, {
    message: 'Passwords must match',
    path: ['confirmNewPassword'],
  });

// Profile & Settings
export const updateProfileSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional(),
  lastName: z.string().trim().min(1).max(100).optional(),
  countryCode: z.string().trim().length(2).optional(),
  phoneNumber: z.string().trim().min(7).max(25).optional(),
  preferredLanguage: z.string().trim().min(2).max(16).optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(),
  avatarUrl: z.string().url().nullable().optional(),
  currentPassword: z.string().optional(),
});

export const updateSalaryScheduleSchema = z.object({
  expectedSalaryDay: z.number().int().min(1).max(31),
  timezone: z.string().trim().min(2).max(64).optional(),
});

export const updateNotificationPrefsSchema = z.object({
  emailEnabled: z.boolean().optional(),
  pushEnabled: z.boolean().optional(),
  smsEnabled: z.boolean().optional(),
  salaryReceived: z.boolean().optional(),
  disbursementReceipt: z.boolean().optional(),
  splitExecutedSummary: z.boolean().optional(),
  insufficientFundsAlert: z.boolean().optional(),
  upcomingExpectedSalary: z.boolean().optional(),
  monthlySplitSummary: z.boolean().optional(),
});

export const closeAccountSchema = z.object({
  currentPassword: z.string().min(1),
});

// Fees Quote
export const feeQuoteSchema = z.object({
  flow: z.enum([
    'PAY_IN_DVA',
    'PAY_IN_CHECKOUT',
    'BENEFICIARY_PAYOUT',
    'WALLET_ALLOCATION',
    'WALLET_TO_SALARY',
  ]),
  amountMinor: positiveMinorAmountSchema,
});

// KYC
export const submitKycIdentitySchema = z.object({
  method: z.enum(['BVN', 'NIN', 'PASSPORT', 'DRIVERS_LICENSE', 'NATIONAL_ID']),
  identifier: z.string().trim().min(5).max(32),
  dateOfBirth: z.string().trim().optional(),
});

export const verifyKycCodeSchema = z.object({
  code: z.string().trim().min(4).max(12),
});

export const submitKycLivenessSchema = z.object({
  selfieBase64OrUrl: z.string().trim().min(10),
});

// Wallets
export const createWalletSchema = z.object({
  name: z.string().trim().min(1).max(120),
  category: z.enum(WALLET_CATEGORIES as [string, ...string[]]),
  targetAmountMinor: positiveMinorAmountSchema.nullable().optional(),
  accentColor: z.string().trim().min(2).max(32).optional(),
  description: z.string().trim().max(500).optional(),
});

export const updateWalletSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  category: z.enum(WALLET_CATEGORIES as [string, ...string[]]).optional(),
  targetAmountMinor: positiveMinorAmountSchema.nullable().optional(),
  accentColor: z.string().trim().min(2).max(32).optional(),
  description: z.string().trim().max(500).nullable().optional(),
});

export const walletMoveQuoteQuerySchema = z.object({
  amountMinor: positiveMinorAmountSchema,
});

export const walletMoveBodySchema = z.object({
  amountMinor: positiveMinorAmountSchema,
});

export const walletTxQuerySchema = paginationQuerySchema.extend({
  direction: z.enum(['all', 'in', 'out']).default('all'),
  q: z.string().optional(),
});

// Beneficiaries
export const lookupBeneficiarySchema = z.object({
  bankCode: z.string().trim().min(2).max(16),
  accountNumber: z.string().trim().regex(/^\d{10}$/, 'Account number must be 10 digits'),
});

export const createBeneficiarySchema = z.object({
  name: z.string().trim().min(1).max(120),
  category: z.enum(BENEFICIARY_CATEGORIES as [string, ...string[]]),
  bankCode: z.string().trim().min(2).max(16),
  bankName: z.string().trim().min(1).max(120).optional(),
  accountNumber: z.string().trim().regex(/^\d{10}$/, 'Account number must be 10 digits'),
  narration: z.string().trim().max(200).optional(),
});

export const updateBeneficiarySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  category: z.enum(BENEFICIARY_CATEGORIES as [string, ...string[]]).optional(),
  bankCode: z.string().trim().min(2).max(16).optional(),
  accountNumber: z.string().trim().regex(/^\d{10}$/).optional(),
  narration: z.string().trim().max(200).nullable().optional(),
});

// Split Rules
export const listSplitRulesQuerySchema = z.object({
  status: z.enum(['all', 'active', 'paused', 'draft']).default('all'),
  q: z.string().optional(),
});

export const createSplitRuleSchema = z.object({
  ruleName: z.string().trim().min(1).max(120),
  destinationType: z.enum(['WALLET', 'BENEFICIARY']),
  destinationId: z.string().uuid(),
  allocationMethod: z.enum(['FIXED', 'PERCENTAGE']),
  allocationValue: positiveMinorAmountSchema,
  priority: z.number().int().min(1).max(10),
});

export const updateSplitRuleSchema = z.object({
  ruleName: z.string().trim().min(1).max(120).optional(),
  allocationMethod: z.enum(['FIXED', 'PERCENTAGE']).optional(),
  allocationValue: positiveMinorAmountSchema.optional(),
  priority: z.number().int().min(1).max(10).optional(),
});

// Dashboard & Transactions
export const dashboardQuerySchema = z.object({
  period: z.enum(['month', '30d', 'all']).default('month'),
});

export const listTransactionsQuerySchema = paginationQuerySchema.extend({
  type: z.string().optional(),
  status: z.string().optional(),
  walletId: z.string().uuid().optional(),
  beneficiaryId: z.string().uuid().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  q: z.string().optional(),
});

export const receiptQuerySchema = z.object({
  format: z.enum(['json', 'pdf']).default('json'),
});

export const statementQuerySchema = z.object({
  from: z.coerce.date(),
  to: z.coerce.date(),
  format: z.enum(['csv', 'pdf']).default('csv'),
});

export const notificationsQuerySchema = paginationQuerySchema.extend({
  unreadOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

// Admin
export const adminUsersQuerySchema = paginationQuerySchema.extend({
  q: z.string().optional(),
  kycStatus: z.string().optional(),
  eligibleForPayIn: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
});

export const adminSalaryTxQuerySchema = paginationQuerySchema.extend({
  userId: z.string().uuid().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export const adminPayInPreviewSchema = z.object({
  targetUserId: z.string().uuid(),
  targetSalaryMinor: positiveMinorAmountSchema,
});

export const adminPayInCreateSchema = z.object({
  targetUserId: z.string().uuid(),
  targetSalaryMinor: positiveMinorAmountSchema,
  mode: z.enum(['sandbox_bank_charge', 'checkout']).default('sandbox_bank_charge'),
});

export const adminProfileUpdateSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional(),
  lastName: z.string().trim().min(1).max(100).optional(),
  phoneNumber: z.string().trim().min(7).max(25).optional(),
});

export const adminReconcileSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
