import { pgEnum } from 'drizzle-orm/pg-core';

export const roleEnum = pgEnum('role_code', ['CUSTOMER', 'SUPPORT_ADMIN', 'SUPER_ADMIN']);
export const themeEnum = pgEnum('ui_theme', ['light', 'dark', 'system']);
export const tokenPurposeEnum = pgEnum('auth_token_purpose', ['EMAIL_VERIFY', 'PASSWORD_RESET']);

export const kycMethodEnum = pgEnum('kyc_identity_method', [
  'BVN',
  'NIN',
  'PASSPORT',
  'DRIVERS_LICENSE',
  'NATIONAL_ID',
]);

export const kycSubStatusEnum = pgEnum('kyc_sub_status', [
  'NOT_STARTED',
  'IN_PROGRESS',
  'PENDING_REVIEW',
  'ACTION_REQUIRED',
  'APPROVED',
  'REJECTED',
]);

export const kycOverallStatusEnum = pgEnum('kyc_overall_status', [
  'NOT_STARTED',
  'IN_PROGRESS',
  'PENDING_REVIEW',
  'ACTION_REQUIRED',
  'APPROVED',
  'REJECTED',
  'REVERIFICATION_REQUIRED',
]);

export const kycTierEnum = pgEnum('kyc_tier', ['TIER_0', 'TIER_1']);

export const salaryAccountStatusEnum = pgEnum('salary_account_status', [
  'NOT_STARTED',
  'PENDING',
  'PROVISIONED',
  'FAILED',
]);

export const walletCategoryEnum = pgEnum('wallet_category', [
  'SAVINGS',
  'EMERGENCY',
  'RENT',
  'BILLS',
  'EDUCATION',
  'TRAVEL',
  'INVESTMENT',
  'OTHER',
]);

export const beneficiaryCategoryEnum = pgEnum('beneficiary_category', [
  'FAMILY',
  'PERSONAL',
  'RENT',
  'UTILITIES',
  'EDUCATION',
  'BILLS',
  'OTHER',
]);

export const payoutRailEnum = pgEnum('payout_rail', [
  'NUBAN',
  'ACH',
  'FASTER_PAYMENTS',
  'SEPA',
  'MOBILE_MONEY',
]);

export const destinationTypeEnum = pgEnum('split_destination_type', ['WALLET', 'BENEFICIARY']);
export const allocationMethodEnum = pgEnum('split_allocation_method', ['FIXED', 'PERCENTAGE']);
export const splitRuleStatusEnum = pgEnum('split_rule_status', [
  'DRAFT',
  'ACTIVE',
  'PAUSED',
  'ARCHIVED',
]);

export const ledgerOwnerTypeEnum = pgEnum('ledger_owner_type', ['USER', 'SYSTEM']);
export const ledgerAccountTypeEnum = pgEnum('ledger_account_type', [
  'USER_SALARY_ACCOUNT',
  'USER_WALLET',
  'SYSTEM_PAYSTACK_SETTLEMENT',
  'SYSTEM_OUTBOUND_CLEARING',
  'SYSTEM_PLATFORM_REVENUE',
  'SYSTEM_PROVIDER_FEE_EXPENSE',
]);

export const ledgerDirectionEnum = pgEnum('ledger_direction', ['DEBIT', 'CREDIT']);

export const ledgerJournalTypeEnum = pgEnum('ledger_journal_type', [
  'SALARY_RECEIPT',
  'WALLET_ALLOCATION',
  'WALLET_TO_SALARY',
  'PAYOUT_HOLD',
  'PAYOUT_SETTLE',
  'PAYOUT_REVERSAL',
  'FEE_SETTLE',
]);

export const salaryDepositStatusEnum = pgEnum('salary_deposit_status', ['CONFIRMED', 'DISPUTED']);
export const splitTriggerTypeEnum = pgEnum('split_trigger_type', ['AUTOMATIC', 'MANUAL_RUN_NOW']);
export const splitExecutionStatusEnum = pgEnum('split_execution_status', [
  'PENDING',
  'SUCCESSFUL',
  'PARTIALLY_COMPLETED',
  'FAILED',
]);

export const splitItemStatusEnum = pgEnum('split_item_status', [
  'SUCCESS',
  'PENDING',
  'FAILED',
  'SKIPPED_INSUFFICIENT_FUNDS',
  'REVERSED',
]);

export const transactionTypeEnum = pgEnum('transaction_type', [
  'SALARY_RECEIPT',
  'WALLET_ALLOCATION',
  'BENEFICIARY_TRANSFER',
  'WALLET_TO_SALARY',
  'REVERSAL',
]);

export const transactionStatusEnum = pgEnum('transaction_status', [
  'PENDING',
  'UNCERTAIN',
  'RETRYING',
  'SUCCESS',
  'FAILED',
  'REVERSED',
]);

export const attemptStatusEnum = pgEnum('transfer_attempt_status', [
  'INITIATED',
  'PENDING',
  'UNCERTAIN',
  'SUCCESS',
  'FAILED',
  'REVERSED',
]);

export const adminPayInStatusEnum = pgEnum('admin_payin_status', [
  'INITIATED',
  'PENDING',
  'CONFIRMED',
  'FAILED',
]);

export const outboxStatusEnum = pgEnum('outbox_status', [
  'PENDING',
  'PROCESSING',
  'SENT',
  'DEAD',
]);

export const webhookStatusEnum = pgEnum('webhook_status', [
  'RECEIVED',
  'PROCESSED',
  'IGNORED',
  'FAILED',
]);

export const mismatchTypeEnum = pgEnum('reconciliation_mismatch_type', [
  'MISSING_LOCAL_RECORD',
  'MISSING_PROVIDER_RECORD',
  'AMOUNT_OR_FEE_MISMATCH',
  'LEDGER_IMBALANCE',
]);
