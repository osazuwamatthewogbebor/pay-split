import {
  boolean,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  kycMethodEnum,
  kycOverallStatusEnum,
  kycSubStatusEnum,
  kycTierEnum,
  roleEnum,
  salaryAccountStatusEnum,
  themeEnum,
  tokenPurposeEnum,
} from './enums.js';

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    displayId: varchar('display_id', { length: 32 }).notNull().unique(),
    firstName: varchar('first_name', { length: 100 }).notNull(),
    lastName: varchar('last_name', { length: 100 }).notNull(),
    email: varchar('email', { length: 255 }).notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    role: roleEnum('role').notNull().default('CUSTOMER'),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    countryCode: varchar('country_code', { length: 2 }),
    currency: varchar('currency', { length: 3 }).notNull().default('NGN'),
    phoneNumber: varchar('phone_number', { length: 32 }),
    expectedSalaryDay: smallint('expected_salary_day'),
    timezone: varchar('timezone', { length: 64 }).notNull().default('Africa/Lagos'),
    preferredLanguage: varchar('preferred_language', { length: 16 }).notNull().default('en'),
    theme: themeEnum('theme').notNull().default('light'),
    avatarUrl: text('avatar_url'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('users_role_idx').on(t.role)],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenFamilyId: uuid('token_family_id').notNull(),
    refreshTokenHash: varchar('refresh_token_hash', { length: 128 }).notNull().unique(),
    deviceLabel: varchar('device_label', { length: 120 }),
    userAgent: text('user_agent'),
    ipAddress: varchar('ip_address', { length: 64 }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('sessions_user_id_idx').on(t.userId),
    index('sessions_family_id_idx').on(t.tokenFamilyId),
  ],
);

export const authTokens = pgTable(
  'auth_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: tokenPurposeEnum('purpose').notNull(),
    tokenHash: varchar('token_hash', { length: 128 }).notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('auth_tokens_user_purpose_idx').on(t.userId, t.purpose)],
);

export const notificationPreferences = pgTable('notification_preferences', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  emailEnabled: boolean('email_enabled').notNull().default(true),
  pushEnabled: boolean('push_enabled').notNull().default(false),
  smsEnabled: boolean('sms_enabled').notNull().default(false),
  salaryReceived: boolean('salary_received').notNull().default(true),
  disbursementReceipt: boolean('disbursement_receipt').notNull().default(true),
  splitExecutedSummary: boolean('split_executed_summary').notNull().default(true),
  insufficientFundsAlert: boolean('insufficient_funds_alert').notNull().default(true),
  upcomingExpectedSalary: boolean('upcoming_expected_salary').notNull().default(true),
  monthlySplitSummary: boolean('monthly_split_summary').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const kycVerifications = pgTable(
  'kyc_verifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    countryCode: varchar('country_code', { length: 2 }).notNull(),
    provider: varchar('provider', { length: 40 }).notNull(),
    providerReference: varchar('provider_reference', { length: 160 }),
    identityMethod: kycMethodEnum('identity_method'),
    identityStatus: kycSubStatusEnum('identity_status').notNull().default('NOT_STARTED'),
    livenessStatus: kycSubStatusEnum('liveness_status').notNull().default('NOT_STARTED'),
    status: kycOverallStatusEnum('status').notNull().default('NOT_STARTED'),
    tier: kycTierEnum('tier').notNull().default('TIER_0'),
    identifierLast4: varchar('identifier_last4', { length: 8 }),
    identifierHash: varchar('identifier_hash', { length: 128 }),
    encryptedPayload: text('encrypted_payload'),
    actionRequiredReason: text('action_required_reason'),
    rejectionReason: text('rejection_reason'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('kyc_status_idx').on(t.status),
    index('kyc_provider_ref_idx').on(t.providerReference),
  ],
);

export const salaryAccounts = pgTable(
  'salary_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    currency: varchar('currency', { length: 3 }).notNull().default('NGN'),
    provider: varchar('provider', { length: 40 }).notNull(),
    providerCustomerCode: varchar('provider_customer_code', { length: 120 }),
    providerAccountId: varchar('provider_account_id', { length: 120 }),
    accountNumber: varchar('account_number', { length: 32 }),
    accountName: varchar('account_name', { length: 160 }),
    bankName: varchar('bank_name', { length: 120 }),
    bankCode: varchar('bank_code', { length: 32 }),
    status: salaryAccountStatusEnum('status').notNull().default('NOT_STARTED'),
    failureReason: text('failure_reason'),
    provisionedAt: timestamp('provisioned_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('salary_accounts_user_currency_uidx').on(t.userId, t.currency),
    index('salary_accounts_acct_num_idx').on(t.accountNumber),
  ],
);
