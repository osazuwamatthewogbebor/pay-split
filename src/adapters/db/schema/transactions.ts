import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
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
import { salaryAccounts, users } from './identity.js';
import { ledgerAccounts, ledgerJournals } from './ledger.js';
import { beneficiaries, splitRules, wallets } from './destinations.js';
import {
  allocationMethodEnum,
  attemptStatusEnum,
  destinationTypeEnum,
  salaryDepositStatusEnum,
  splitExecutionStatusEnum,
  splitItemStatusEnum,
  splitTriggerTypeEnum,
  transactionStatusEnum,
  transactionTypeEnum,
} from './enums.js';

export const salaryDeposits = pgTable(
  'salary_deposits',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    salaryAccountId: uuid('salary_account_id')
      .notNull()
      .references(() => salaryAccounts.id, { onDelete: 'restrict' }),
    currency: varchar('currency', { length: 3 }).notNull().default('NGN'),
    provider: varchar('provider', { length: 40 }).notNull(),
    providerReference: varchar('provider_reference', { length: 160 }).notNull(),
    channel: varchar('channel', { length: 64 }).notNull(),
    grossAmountMinor: bigint('gross_amount_minor', { mode: 'bigint' }).notNull(),
    providerFeeMinor: bigint('provider_fee_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    platformFeeMinor: bigint('platform_fee_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    netCreditedMinor: bigint('net_credited_minor', { mode: 'bigint' }).notNull(),
    unallocatedMinor: bigint('unallocated_minor', { mode: 'bigint' }).notNull(),
    status: salaryDepositStatusEnum('status').notNull().default('CONFIRMED'),
    isAdminTest: boolean('is_admin_test').notNull().default(false),
    adminPayInRunId: uuid('admin_payin_run_id'),
    ledgerJournalId: uuid('ledger_journal_id')
      .notNull()
      .references(() => ledgerJournals.id, { onDelete: 'restrict' }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('salary_deposits_provider_ref_uidx').on(t.provider, t.providerReference),
    index('salary_deposits_user_idx').on(t.userId, t.confirmedAt),
  ],
);

export const splitExecutions = pgTable(
  'split_executions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    currency: varchar('currency', { length: 3 }).notNull().default('NGN'),
    triggerType: splitTriggerTypeEnum('trigger_type').notNull(),
    salaryDepositId: uuid('salary_deposit_id').references(() => salaryDeposits.id, {
      onDelete: 'restrict',
    }),
    salaryBasisMinor: bigint('salary_basis_minor', { mode: 'bigint' }).notNull(),
    totalWalletAllocatedMinor: bigint('total_wallet_allocated_minor', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    totalBeneficiaryRequestedMinor: bigint('total_beneficiary_requested_minor', {
      mode: 'bigint',
    })
      .notNull()
      .default(sql`0`),
    totalProviderFeeMinor: bigint('total_provider_fee_minor', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    totalPlatformFeeMinor: bigint('total_platform_fee_minor', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    remainingSalaryMinor: bigint('remaining_salary_minor', { mode: 'bigint' }).notNull(),
    status: splitExecutionStatusEnum('status').notNull().default('PENDING'),
    idempotencyKey: varchar('idempotency_key', { length: 128 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (t) => [
    index('split_executions_user_idx').on(t.userId, t.createdAt),
    uniqueIndex('split_executions_auto_deposit_uidx')
      .on(t.salaryDepositId)
      .where(sql`${t.triggerType} = 'AUTOMATIC' AND ${t.salaryDepositId} IS NOT NULL`),
  ],
);

export const transactions = pgTable(
  'transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    reference: varchar('reference', { length: 120 }).notNull().unique(),
    providerReference: varchar('provider_reference', { length: 160 }),
    currency: varchar('currency', { length: 3 }).notNull().default('NGN'),
    type: transactionTypeEnum('type').notNull(),
    status: transactionStatusEnum('status').notNull().default('PENDING'),
    sourceLedgerAccountId: uuid('source_ledger_account_id')
      .notNull()
      .references(() => ledgerAccounts.id, { onDelete: 'restrict' }),
    destinationLedgerAccountId: uuid('destination_ledger_account_id').references(
      () => ledgerAccounts.id,
      { onDelete: 'restrict' },
    ),
    walletId: uuid('wallet_id').references(() => wallets.id, { onDelete: 'set null' }),
    beneficiaryId: uuid('beneficiary_id').references(() => beneficiaries.id, {
      onDelete: 'set null',
    }),
    splitExecutionId: uuid('split_execution_id').references(() => splitExecutions.id, {
      onDelete: 'set null',
    }),
    splitRuleId: uuid('split_rule_id').references(() => splitRules.id, {
      onDelete: 'set null',
    }),
    grossAmountMinor: bigint('gross_amount_minor', { mode: 'bigint' }).notNull(),
    principalMinor: bigint('principal_minor', { mode: 'bigint' }).notNull(),
    providerFeeMinor: bigint('provider_fee_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    platformFeeMinor: bigint('platform_fee_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    totalFeeMinor: bigint('total_fee_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    netAmountMinor: bigint('net_amount_minor', { mode: 'bigint' }).notNull(),
    description: text('description').notNull(),
    failureReason: text('failure_reason'),
    nextStepHint: text('next_step_hint'),
    settledAt: timestamp('settled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('transactions_user_created_idx').on(t.userId, t.createdAt),
    index('transactions_provider_ref_idx').on(t.providerReference),
    index('transactions_status_idx').on(t.status),
  ],
);

export const splitExecutionItems = pgTable(
  'split_execution_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    splitExecutionId: uuid('split_execution_id')
      .notNull()
      .references(() => splitExecutions.id, { onDelete: 'cascade' }),
    splitRuleId: uuid('split_rule_id').references(() => splitRules.id, {
      onDelete: 'set null',
    }),
    salaryDepositId: uuid('salary_deposit_id').references(() => salaryDeposits.id, {
      onDelete: 'restrict',
    }),
    prioritySnapshot: smallint('priority_snapshot').notNull(),
    ruleNameSnapshot: varchar('rule_name_snapshot', { length: 120 }).notNull(),
    destinationType: destinationTypeEnum('destination_type').notNull(),
    destinationId: uuid('destination_id').notNull(),
    destinationNameSnapshot: varchar('destination_name_snapshot', { length: 160 }).notNull(),
    allocationMethodSnapshot: allocationMethodEnum('allocation_method_snapshot').notNull(),
    allocationValueSnapshot: bigint('allocation_value_snapshot', { mode: 'bigint' }).notNull(),
    requestedPrincipalMinor: bigint('requested_principal_minor', { mode: 'bigint' }).notNull(),
    actualPrincipalMinor: bigint('actual_principal_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    providerFeeMinor: bigint('provider_fee_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    platformFeeMinor: bigint('platform_fee_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    availableBeforeMinor: bigint('available_before_minor', { mode: 'bigint' }).notNull(),
    status: splitItemStatusEnum('status').notNull(),
    skipReason: text('skip_reason'),
    transactionId: uuid('transaction_id').references(() => transactions.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('split_items_execution_idx').on(t.splitExecutionId),
    uniqueIndex('split_items_deposit_rule_uidx')
      .on(t.salaryDepositId, t.splitRuleId)
      .where(
        sql`${t.salaryDepositId} IS NOT NULL AND ${t.splitRuleId} IS NOT NULL AND ${t.status} IN ('SUCCESS', 'PENDING')`,
      ),
  ],
);

export const transferAttempts = pgTable(
  'transfer_attempts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    transactionId: uuid('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
    attemptNumber: smallint('attempt_number').notNull(),
    providerReference: varchar('provider_reference', { length: 160 }).notNull().unique(),
    providerTransferCode: varchar('provider_transfer_code', { length: 120 }),
    status: attemptStatusEnum('status').notNull().default('INITIATED'),
    providerResponse: jsonb('provider_response').$type<Record<string, unknown>>(),
    failureReason: text('failure_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('transfer_attempts_tx_idx').on(t.transactionId)],
);
