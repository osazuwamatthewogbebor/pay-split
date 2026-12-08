import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './identity.js';
import {
  ledgerAccountTypeEnum,
  ledgerDirectionEnum,
  ledgerJournalTypeEnum,
  ledgerOwnerTypeEnum,
} from './enums.js';

export const ledgerAccounts = pgTable(
  'ledger_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ownerType: ledgerOwnerTypeEnum('owner_type').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'restrict' }),
    accountType: ledgerAccountTypeEnum('account_type').notNull(),
    currency: varchar('currency', { length: 3 }).notNull().default('NGN'),
    normalBalance: ledgerDirectionEnum('normal_balance').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('ledger_accounts_user_idx').on(t.userId),
    uniqueIndex('ledger_accounts_system_uidx')
      .on(t.accountType, t.currency)
      .where(sql`${t.ownerType} = 'SYSTEM'`),
    uniqueIndex('ledger_accounts_user_salary_uidx')
      .on(t.userId, t.currency)
      .where(sql`${t.accountType} = 'USER_SALARY_ACCOUNT'`),
  ],
);

export const ledgerJournals = pgTable('ledger_journals', {
  id: uuid('id').defaultRandom().primaryKey(),
  reference: varchar('reference', { length: 120 }).notNull().unique(),
  currency: varchar('currency', { length: 3 }).notNull().default('NGN'),
  journalType: ledgerJournalTypeEnum('journal_type').notNull(),
  description: text('description').notNull(),
  sourceTransactionId: uuid('source_transaction_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    journalId: uuid('journal_id')
      .notNull()
      .references(() => ledgerJournals.id, { onDelete: 'restrict' }),
    ledgerAccountId: uuid('ledger_account_id')
      .notNull()
      .references(() => ledgerAccounts.id, { onDelete: 'restrict' }),
    currency: varchar('currency', { length: 3 }).notNull().default('NGN'),
    direction: ledgerDirectionEnum('direction').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('ledger_entries_account_idx').on(t.ledgerAccountId, t.createdAt),
    index('ledger_entries_journal_idx').on(t.journalId),
    check('ledger_entries_positive_amt', sql`${t.amountMinor} > 0`),
  ],
);
