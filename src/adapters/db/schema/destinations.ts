import { sql } from 'drizzle-orm';
import {
  bigint,
  index,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './identity.js';
import { ledgerAccounts } from './ledger.js';
import {
  allocationMethodEnum,
  beneficiaryCategoryEnum,
  destinationTypeEnum,
  payoutRailEnum,
  splitRuleStatusEnum,
  walletCategoryEnum,
} from './enums.js';

export const wallets = pgTable(
  'wallets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    currency: varchar('currency', { length: 3 }).notNull().default('NGN'),
    name: varchar('name', { length: 120 }).notNull(),
    category: walletCategoryEnum('category').notNull(),
    targetAmountMinor: bigint('target_amount_minor', { mode: 'bigint' }),
    accentColor: varchar('accent_color', { length: 32 }).notNull().default('green'),
    description: text('description'),
    ledgerAccountId: uuid('ledger_account_id')
      .notNull()
      .unique()
      .references(() => ledgerAccounts.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('wallets_user_id_idx').on(t.userId)],
);

export const beneficiaries = pgTable(
  'beneficiaries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    countryCode: varchar('country_code', { length: 2 }).notNull().default('NG'),
    currency: varchar('currency', { length: 3 }).notNull().default('NGN'),
    payoutRail: payoutRailEnum('payout_rail').notNull().default('NUBAN'),
    name: varchar('name', { length: 120 }).notNull(),
    category: beneficiaryCategoryEnum('category').notNull(),
    bankCode: varchar('bank_code', { length: 32 }).notNull(),
    bankName: varchar('bank_name', { length: 120 }).notNull(),
    accountNumberEncrypted: text('account_number_encrypted').notNull(),
    accountNumberHash: varchar('account_number_hash', { length: 128 }).notNull(),
    accountNumberMasked: varchar('account_number_masked', { length: 32 }).notNull(),
    accountName: varchar('account_name', { length: 160 }).notNull(),
    narration: varchar('narration', { length: 200 }),
    provider: varchar('provider', { length: 40 }).notNull().default('paystack'),
    providerRecipientCode: varchar('provider_recipient_code', { length: 120 }).notNull(),
    railMetadata: jsonb('rail_metadata').$type<Record<string, string>>(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('beneficiaries_user_id_idx').on(t.userId)],
);

export const splitRules = pgTable(
  'split_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    currency: varchar('currency', { length: 3 }).notNull().default('NGN'),
    ruleName: varchar('rule_name', { length: 120 }).notNull(),
    destinationType: destinationTypeEnum('destination_type').notNull(),
    destinationId: uuid('destination_id').notNull(),
    allocationMethod: allocationMethodEnum('allocation_method').notNull(),
    allocationValue: bigint('allocation_value', { mode: 'bigint' }).notNull(),
    priority: smallint('priority').notNull(),
    status: splitRuleStatusEnum('status').notNull().default('DRAFT'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('split_rules_user_status_idx').on(t.userId, t.status),
    uniqueIndex('split_rules_one_per_dest_uidx')
      .on(t.userId, t.destinationType, t.destinationId)
      .where(sql`${t.deletedAt} IS NULL AND ${t.status} <> 'ARCHIVED'`),
  ],
);
