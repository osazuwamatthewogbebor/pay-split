CREATE TYPE "public"."admin_payin_status" AS ENUM('INITIATED', 'PENDING', 'CONFIRMED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."split_allocation_method" AS ENUM('FIXED', 'PERCENTAGE');--> statement-breakpoint
CREATE TYPE "public"."transfer_attempt_status" AS ENUM('INITIATED', 'PENDING', 'UNCERTAIN', 'SUCCESS', 'FAILED', 'REVERSED');--> statement-breakpoint
CREATE TYPE "public"."beneficiary_category" AS ENUM('FAMILY', 'PERSONAL', 'RENT', 'UTILITIES', 'EDUCATION', 'BILLS', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."split_destination_type" AS ENUM('WALLET', 'BENEFICIARY');--> statement-breakpoint
CREATE TYPE "public"."kyc_identity_method" AS ENUM('BVN', 'NIN', 'PASSPORT', 'DRIVERS_LICENSE', 'NATIONAL_ID');--> statement-breakpoint
CREATE TYPE "public"."kyc_overall_status" AS ENUM('NOT_STARTED', 'IN_PROGRESS', 'PENDING_REVIEW', 'ACTION_REQUIRED', 'APPROVED', 'REJECTED', 'REVERIFICATION_REQUIRED');--> statement-breakpoint
CREATE TYPE "public"."kyc_sub_status" AS ENUM('NOT_STARTED', 'IN_PROGRESS', 'PENDING_REVIEW', 'ACTION_REQUIRED', 'APPROVED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."kyc_tier" AS ENUM('TIER_0', 'TIER_1');--> statement-breakpoint
CREATE TYPE "public"."ledger_account_type" AS ENUM('USER_SALARY_ACCOUNT', 'USER_WALLET', 'SYSTEM_PAYSTACK_SETTLEMENT', 'SYSTEM_OUTBOUND_CLEARING', 'SYSTEM_PLATFORM_REVENUE', 'SYSTEM_PROVIDER_FEE_EXPENSE');--> statement-breakpoint
CREATE TYPE "public"."ledger_direction" AS ENUM('DEBIT', 'CREDIT');--> statement-breakpoint
CREATE TYPE "public"."ledger_journal_type" AS ENUM('SALARY_RECEIPT', 'WALLET_ALLOCATION', 'WALLET_TO_SALARY', 'PAYOUT_HOLD', 'PAYOUT_SETTLE', 'PAYOUT_REVERSAL', 'FEE_SETTLE');--> statement-breakpoint
CREATE TYPE "public"."ledger_owner_type" AS ENUM('USER', 'SYSTEM');--> statement-breakpoint
CREATE TYPE "public"."reconciliation_mismatch_type" AS ENUM('MISSING_LOCAL_RECORD', 'MISSING_PROVIDER_RECORD', 'AMOUNT_OR_FEE_MISMATCH', 'LEDGER_IMBALANCE');--> statement-breakpoint
CREATE TYPE "public"."outbox_status" AS ENUM('PENDING', 'PROCESSING', 'SENT', 'DEAD');--> statement-breakpoint
CREATE TYPE "public"."payout_rail" AS ENUM('NUBAN', 'ACH', 'FASTER_PAYMENTS', 'SEPA', 'MOBILE_MONEY');--> statement-breakpoint
CREATE TYPE "public"."role_code" AS ENUM('CUSTOMER', 'SUPPORT_ADMIN', 'SUPER_ADMIN');--> statement-breakpoint
CREATE TYPE "public"."salary_account_status" AS ENUM('NOT_STARTED', 'PENDING', 'PROVISIONED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."salary_deposit_status" AS ENUM('CONFIRMED', 'DISPUTED');--> statement-breakpoint
CREATE TYPE "public"."split_execution_status" AS ENUM('PENDING', 'SUCCESSFUL', 'PARTIALLY_COMPLETED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."split_item_status" AS ENUM('SUCCESS', 'PENDING', 'FAILED', 'SKIPPED_INSUFFICIENT_FUNDS', 'REVERSED');--> statement-breakpoint
CREATE TYPE "public"."split_rule_status" AS ENUM('DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED');--> statement-breakpoint
CREATE TYPE "public"."split_trigger_type" AS ENUM('AUTOMATIC', 'MANUAL_RUN_NOW');--> statement-breakpoint
CREATE TYPE "public"."ui_theme" AS ENUM('light', 'dark', 'system');--> statement-breakpoint
CREATE TYPE "public"."auth_token_purpose" AS ENUM('EMAIL_VERIFY', 'PASSWORD_RESET');--> statement-breakpoint
CREATE TYPE "public"."transaction_status" AS ENUM('PENDING', 'UNCERTAIN', 'RETRYING', 'SUCCESS', 'FAILED', 'REVERSED');--> statement-breakpoint
CREATE TYPE "public"."transaction_type" AS ENUM('SALARY_RECEIPT', 'WALLET_ALLOCATION', 'BENEFICIARY_TRANSFER', 'WALLET_TO_SALARY', 'REVERSAL');--> statement-breakpoint
CREATE TYPE "public"."wallet_category" AS ENUM('SAVINGS', 'EMERGENCY', 'RENT', 'BILLS', 'EDUCATION', 'TRAVEL', 'INVESTMENT', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."webhook_status" AS ENUM('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED');--> statement-breakpoint
CREATE TABLE "auth_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"purpose" "auth_token_purpose" NOT NULL,
	"token_hash" varchar(128) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auth_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "kyc_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"country_code" varchar(2) NOT NULL,
	"provider" varchar(40) NOT NULL,
	"provider_reference" varchar(160),
	"identity_method" "kyc_identity_method",
	"identity_status" "kyc_sub_status" DEFAULT 'NOT_STARTED' NOT NULL,
	"liveness_status" "kyc_sub_status" DEFAULT 'NOT_STARTED' NOT NULL,
	"status" "kyc_overall_status" DEFAULT 'NOT_STARTED' NOT NULL,
	"tier" "kyc_tier" DEFAULT 'TIER_0' NOT NULL,
	"identifier_last4" varchar(8),
	"identifier_hash" varchar(128),
	"encrypted_payload" text,
	"action_required_reason" text,
	"rejection_reason" text,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kyc_verifications_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"email_enabled" boolean DEFAULT true NOT NULL,
	"push_enabled" boolean DEFAULT false NOT NULL,
	"sms_enabled" boolean DEFAULT false NOT NULL,
	"salary_received" boolean DEFAULT true NOT NULL,
	"disbursement_receipt" boolean DEFAULT true NOT NULL,
	"split_executed_summary" boolean DEFAULT true NOT NULL,
	"insufficient_funds_alert" boolean DEFAULT true NOT NULL,
	"upcoming_expected_salary" boolean DEFAULT true NOT NULL,
	"monthly_split_summary" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "salary_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"currency" varchar(3) DEFAULT 'NGN' NOT NULL,
	"provider" varchar(40) NOT NULL,
	"provider_customer_code" varchar(120),
	"provider_account_id" varchar(120),
	"account_number" varchar(32),
	"account_name" varchar(160),
	"bank_name" varchar(120),
	"bank_code" varchar(32),
	"status" "salary_account_status" DEFAULT 'NOT_STARTED' NOT NULL,
	"failure_reason" text,
	"provisioned_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_family_id" uuid NOT NULL,
	"refresh_token_hash" varchar(128) NOT NULL,
	"device_label" varchar(120),
	"user_agent" text,
	"ip_address" varchar(64),
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_refresh_token_hash_unique" UNIQUE("refresh_token_hash")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"display_id" varchar(32) NOT NULL,
	"first_name" varchar(100) NOT NULL,
	"last_name" varchar(100) NOT NULL,
	"email" varchar(255) NOT NULL,
	"password_hash" text NOT NULL,
	"role" "role_code" DEFAULT 'CUSTOMER' NOT NULL,
	"email_verified_at" timestamp with time zone,
	"country_code" varchar(2),
	"currency" varchar(3) DEFAULT 'NGN' NOT NULL,
	"phone_number" varchar(32),
	"expected_salary_day" smallint,
	"timezone" varchar(64) DEFAULT 'Africa/Lagos' NOT NULL,
	"preferred_language" varchar(16) DEFAULT 'en' NOT NULL,
	"theme" "ui_theme" DEFAULT 'light' NOT NULL,
	"avatar_url" text,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_display_id_unique" UNIQUE("display_id"),
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "ledger_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_type" "ledger_owner_type" NOT NULL,
	"user_id" uuid,
	"account_type" "ledger_account_type" NOT NULL,
	"currency" varchar(3) DEFAULT 'NGN' NOT NULL,
	"normal_balance" "ledger_direction" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"journal_id" uuid NOT NULL,
	"ledger_account_id" uuid NOT NULL,
	"currency" varchar(3) DEFAULT 'NGN' NOT NULL,
	"direction" "ledger_direction" NOT NULL,
	"amount_minor" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_entries_positive_amt" CHECK ("ledger_entries"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "ledger_journals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" varchar(120) NOT NULL,
	"currency" varchar(3) DEFAULT 'NGN' NOT NULL,
	"journal_type" "ledger_journal_type" NOT NULL,
	"description" text NOT NULL,
	"source_transaction_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_journals_reference_unique" UNIQUE("reference")
);
--> statement-breakpoint
CREATE TABLE "beneficiaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"country_code" varchar(2) DEFAULT 'NG' NOT NULL,
	"currency" varchar(3) DEFAULT 'NGN' NOT NULL,
	"payout_rail" "payout_rail" DEFAULT 'NUBAN' NOT NULL,
	"name" varchar(120) NOT NULL,
	"category" "beneficiary_category" NOT NULL,
	"bank_code" varchar(32) NOT NULL,
	"bank_name" varchar(120) NOT NULL,
	"account_number_encrypted" text NOT NULL,
	"account_number_hash" varchar(128) NOT NULL,
	"account_number_masked" varchar(32) NOT NULL,
	"account_name" varchar(160) NOT NULL,
	"narration" varchar(200),
	"provider" varchar(40) DEFAULT 'paystack' NOT NULL,
	"provider_recipient_code" varchar(120) NOT NULL,
	"rail_metadata" jsonb,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "split_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"currency" varchar(3) DEFAULT 'NGN' NOT NULL,
	"rule_name" varchar(120) NOT NULL,
	"destination_type" "split_destination_type" NOT NULL,
	"destination_id" uuid NOT NULL,
	"allocation_method" "split_allocation_method" NOT NULL,
	"allocation_value" bigint NOT NULL,
	"priority" smallint NOT NULL,
	"status" "split_rule_status" DEFAULT 'DRAFT' NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wallets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"currency" varchar(3) DEFAULT 'NGN' NOT NULL,
	"name" varchar(120) NOT NULL,
	"category" "wallet_category" NOT NULL,
	"target_amount_minor" bigint,
	"accent_color" varchar(32) DEFAULT 'green' NOT NULL,
	"description" text,
	"ledger_account_id" uuid NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallets_ledger_account_id_unique" UNIQUE("ledger_account_id")
);
--> statement-breakpoint
CREATE TABLE "salary_deposits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"salary_account_id" uuid NOT NULL,
	"currency" varchar(3) DEFAULT 'NGN' NOT NULL,
	"provider" varchar(40) NOT NULL,
	"provider_reference" varchar(160) NOT NULL,
	"channel" varchar(64) NOT NULL,
	"gross_amount_minor" bigint NOT NULL,
	"provider_fee_minor" bigint DEFAULT 0 NOT NULL,
	"platform_fee_minor" bigint DEFAULT 0 NOT NULL,
	"net_credited_minor" bigint NOT NULL,
	"unallocated_minor" bigint NOT NULL,
	"status" "salary_deposit_status" DEFAULT 'CONFIRMED' NOT NULL,
	"is_admin_test" boolean DEFAULT false NOT NULL,
	"admin_payin_run_id" uuid,
	"ledger_journal_id" uuid NOT NULL,
	"confirmed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "split_execution_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"split_execution_id" uuid NOT NULL,
	"split_rule_id" uuid,
	"salary_deposit_id" uuid,
	"priority_snapshot" smallint NOT NULL,
	"rule_name_snapshot" varchar(120) NOT NULL,
	"destination_type" "split_destination_type" NOT NULL,
	"destination_id" uuid NOT NULL,
	"destination_name_snapshot" varchar(160) NOT NULL,
	"allocation_method_snapshot" "split_allocation_method" NOT NULL,
	"allocation_value_snapshot" bigint NOT NULL,
	"requested_principal_minor" bigint NOT NULL,
	"actual_principal_minor" bigint DEFAULT 0 NOT NULL,
	"provider_fee_minor" bigint DEFAULT 0 NOT NULL,
	"platform_fee_minor" bigint DEFAULT 0 NOT NULL,
	"available_before_minor" bigint NOT NULL,
	"status" "split_item_status" NOT NULL,
	"skip_reason" text,
	"transaction_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "split_executions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"currency" varchar(3) DEFAULT 'NGN' NOT NULL,
	"trigger_type" "split_trigger_type" NOT NULL,
	"salary_deposit_id" uuid,
	"salary_basis_minor" bigint NOT NULL,
	"total_wallet_allocated_minor" bigint DEFAULT 0 NOT NULL,
	"total_beneficiary_requested_minor" bigint DEFAULT 0 NOT NULL,
	"total_provider_fee_minor" bigint DEFAULT 0 NOT NULL,
	"total_platform_fee_minor" bigint DEFAULT 0 NOT NULL,
	"remaining_salary_minor" bigint NOT NULL,
	"status" "split_execution_status" DEFAULT 'PENDING' NOT NULL,
	"idempotency_key" varchar(128),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"reference" varchar(120) NOT NULL,
	"provider_reference" varchar(160),
	"currency" varchar(3) DEFAULT 'NGN' NOT NULL,
	"type" "transaction_type" NOT NULL,
	"status" "transaction_status" DEFAULT 'PENDING' NOT NULL,
	"source_ledger_account_id" uuid NOT NULL,
	"destination_ledger_account_id" uuid,
	"wallet_id" uuid,
	"beneficiary_id" uuid,
	"split_execution_id" uuid,
	"split_rule_id" uuid,
	"gross_amount_minor" bigint NOT NULL,
	"principal_minor" bigint NOT NULL,
	"provider_fee_minor" bigint DEFAULT 0 NOT NULL,
	"platform_fee_minor" bigint DEFAULT 0 NOT NULL,
	"total_fee_minor" bigint DEFAULT 0 NOT NULL,
	"net_amount_minor" bigint NOT NULL,
	"description" text NOT NULL,
	"failure_reason" text,
	"next_step_hint" text,
	"settled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transactions_reference_unique" UNIQUE("reference")
);
--> statement-breakpoint
CREATE TABLE "transfer_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"transaction_id" uuid NOT NULL,
	"attempt_number" smallint NOT NULL,
	"provider_reference" varchar(160) NOT NULL,
	"provider_transfer_code" varchar(120),
	"status" "transfer_attempt_status" DEFAULT 'INITIATED' NOT NULL,
	"provider_response" jsonb,
	"failure_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transfer_attempts_provider_reference_unique" UNIQUE("provider_reference")
);
--> statement-breakpoint
CREATE TABLE "admin_pay_in_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_user_id" uuid NOT NULL,
	"target_user_id" uuid NOT NULL,
	"salary_account_id" uuid NOT NULL,
	"currency" varchar(3) DEFAULT 'NGN' NOT NULL,
	"mode" varchar(32) NOT NULL,
	"target_salary_minor" bigint NOT NULL,
	"platform_fee_minor" bigint DEFAULT 0 NOT NULL,
	"estimated_provider_fee_minor" bigint DEFAULT 0 NOT NULL,
	"gross_charge_minor" bigint NOT NULL,
	"provider_reference" varchar(160) NOT NULL,
	"authorization_url" text,
	"status" "admin_payin_status" DEFAULT 'INITIATED' NOT NULL,
	"split_execution_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_pay_in_runs_provider_reference_unique" UNIQUE("provider_reference")
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_user_id" uuid,
	"actor_role" varchar(40),
	"action" varchar(80) NOT NULL,
	"resource_type" varchar(64) NOT NULL,
	"resource_id" varchar(120),
	"request_id" varchar(64),
	"ip_address" varchar(64),
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"scope" varchar(64) NOT NULL,
	"key" varchar(128) NOT NULL,
	"request_hash" varchar(128) NOT NULL,
	"response_status" integer NOT NULL,
	"response_body" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"event_type" varchar(64) NOT NULL,
	"dedupe_key" varchar(200) NOT NULL,
	"title" varchar(160) NOT NULL,
	"body" text NOT NULL,
	"metadata" jsonb,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outbox_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_type" varchar(64) NOT NULL,
	"dedupe_key" varchar(220) NOT NULL,
	"payload" jsonb NOT NULL,
	"status" "outbox_status" DEFAULT 'PENDING' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp with time zone,
	"last_error" text,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbox_events_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "reconciliation_mismatches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"mismatch_type" "reconciliation_mismatch_type" NOT NULL,
	"provider_reference" varchar(160),
	"details" jsonb NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reconciliation_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"triggered_by_user_id" uuid,
	"from_date" timestamp with time zone NOT NULL,
	"to_date" timestamp with time zone NOT NULL,
	"checked_transactions" integer DEFAULT 0 NOT NULL,
	"checked_transfers" integer DEFAULT 0 NOT NULL,
	"auto_healed_count" integer DEFAULT 0 NOT NULL,
	"mismatch_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" varchar(40) NOT NULL,
	"event_key" varchar(200) NOT NULL,
	"event_type" varchar(80) NOT NULL,
	"payload" jsonb NOT NULL,
	"status" "webhook_status" DEFAULT 'RECEIVED' NOT NULL,
	"error_message" text,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "auth_tokens" ADD CONSTRAINT "auth_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kyc_verifications" ADD CONSTRAINT "kyc_verifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_accounts" ADD CONSTRAINT "salary_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_journal_id_ledger_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."ledger_journals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_ledger_account_id_ledger_accounts_id_fk" FOREIGN KEY ("ledger_account_id") REFERENCES "public"."ledger_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "beneficiaries" ADD CONSTRAINT "beneficiaries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_rules" ADD CONSTRAINT "split_rules_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_ledger_account_id_ledger_accounts_id_fk" FOREIGN KEY ("ledger_account_id") REFERENCES "public"."ledger_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_deposits" ADD CONSTRAINT "salary_deposits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_deposits" ADD CONSTRAINT "salary_deposits_salary_account_id_salary_accounts_id_fk" FOREIGN KEY ("salary_account_id") REFERENCES "public"."salary_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_deposits" ADD CONSTRAINT "salary_deposits_ledger_journal_id_ledger_journals_id_fk" FOREIGN KEY ("ledger_journal_id") REFERENCES "public"."ledger_journals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_execution_items" ADD CONSTRAINT "split_execution_items_split_execution_id_split_executions_id_fk" FOREIGN KEY ("split_execution_id") REFERENCES "public"."split_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_execution_items" ADD CONSTRAINT "split_execution_items_split_rule_id_split_rules_id_fk" FOREIGN KEY ("split_rule_id") REFERENCES "public"."split_rules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_execution_items" ADD CONSTRAINT "split_execution_items_salary_deposit_id_salary_deposits_id_fk" FOREIGN KEY ("salary_deposit_id") REFERENCES "public"."salary_deposits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_execution_items" ADD CONSTRAINT "split_execution_items_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_executions" ADD CONSTRAINT "split_executions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_executions" ADD CONSTRAINT "split_executions_salary_deposit_id_salary_deposits_id_fk" FOREIGN KEY ("salary_deposit_id") REFERENCES "public"."salary_deposits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_source_ledger_account_id_ledger_accounts_id_fk" FOREIGN KEY ("source_ledger_account_id") REFERENCES "public"."ledger_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_destination_ledger_account_id_ledger_accounts_id_fk" FOREIGN KEY ("destination_ledger_account_id") REFERENCES "public"."ledger_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_beneficiary_id_beneficiaries_id_fk" FOREIGN KEY ("beneficiary_id") REFERENCES "public"."beneficiaries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_split_execution_id_split_executions_id_fk" FOREIGN KEY ("split_execution_id") REFERENCES "public"."split_executions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_split_rule_id_split_rules_id_fk" FOREIGN KEY ("split_rule_id") REFERENCES "public"."split_rules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_attempts" ADD CONSTRAINT "transfer_attempts_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_pay_in_runs" ADD CONSTRAINT "admin_pay_in_runs_admin_user_id_users_id_fk" FOREIGN KEY ("admin_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_pay_in_runs" ADD CONSTRAINT "admin_pay_in_runs_target_user_id_users_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_pay_in_runs" ADD CONSTRAINT "admin_pay_in_runs_salary_account_id_salary_accounts_id_fk" FOREIGN KEY ("salary_account_id") REFERENCES "public"."salary_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_pay_in_runs" ADD CONSTRAINT "admin_pay_in_runs_split_execution_id_split_executions_id_fk" FOREIGN KEY ("split_execution_id") REFERENCES "public"."split_executions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_mismatches" ADD CONSTRAINT "reconciliation_mismatches_run_id_reconciliation_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."reconciliation_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_runs" ADD CONSTRAINT "reconciliation_runs_triggered_by_user_id_users_id_fk" FOREIGN KEY ("triggered_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auth_tokens_user_purpose_idx" ON "auth_tokens" USING btree ("user_id","purpose");--> statement-breakpoint
CREATE INDEX "kyc_status_idx" ON "kyc_verifications" USING btree ("status");--> statement-breakpoint
CREATE INDEX "kyc_provider_ref_idx" ON "kyc_verifications" USING btree ("provider_reference");--> statement-breakpoint
CREATE UNIQUE INDEX "salary_accounts_user_currency_uidx" ON "salary_accounts" USING btree ("user_id","currency");--> statement-breakpoint
CREATE INDEX "salary_accounts_acct_num_idx" ON "salary_accounts" USING btree ("account_number");--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_family_id_idx" ON "sessions" USING btree ("token_family_id");--> statement-breakpoint
CREATE INDEX "users_role_idx" ON "users" USING btree ("role");--> statement-breakpoint
CREATE INDEX "ledger_accounts_user_idx" ON "ledger_accounts" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_accounts_system_uidx" ON "ledger_accounts" USING btree ("account_type","currency") WHERE "ledger_accounts"."owner_type" = 'SYSTEM';--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_accounts_user_salary_uidx" ON "ledger_accounts" USING btree ("user_id","currency") WHERE "ledger_accounts"."account_type" = 'USER_SALARY_ACCOUNT';--> statement-breakpoint
CREATE INDEX "ledger_entries_account_idx" ON "ledger_entries" USING btree ("ledger_account_id","created_at");--> statement-breakpoint
CREATE INDEX "ledger_entries_journal_idx" ON "ledger_entries" USING btree ("journal_id");--> statement-breakpoint
CREATE INDEX "beneficiaries_user_id_idx" ON "beneficiaries" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "split_rules_user_status_idx" ON "split_rules" USING btree ("user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "split_rules_one_per_dest_uidx" ON "split_rules" USING btree ("user_id","destination_type","destination_id") WHERE "split_rules"."deleted_at" IS NULL AND "split_rules"."status" <> 'ARCHIVED';--> statement-breakpoint
CREATE INDEX "wallets_user_id_idx" ON "wallets" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "salary_deposits_provider_ref_uidx" ON "salary_deposits" USING btree ("provider","provider_reference");--> statement-breakpoint
CREATE INDEX "salary_deposits_user_idx" ON "salary_deposits" USING btree ("user_id","confirmed_at");--> statement-breakpoint
CREATE INDEX "split_items_execution_idx" ON "split_execution_items" USING btree ("split_execution_id");--> statement-breakpoint
CREATE UNIQUE INDEX "split_items_deposit_rule_uidx" ON "split_execution_items" USING btree ("salary_deposit_id","split_rule_id") WHERE "split_execution_items"."salary_deposit_id" IS NOT NULL AND "split_execution_items"."split_rule_id" IS NOT NULL AND "split_execution_items"."status" IN ('SUCCESS', 'PENDING');--> statement-breakpoint
CREATE INDEX "split_executions_user_idx" ON "split_executions" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "split_executions_auto_deposit_uidx" ON "split_executions" USING btree ("salary_deposit_id") WHERE "split_executions"."trigger_type" = 'AUTOMATIC' AND "split_executions"."salary_deposit_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "transactions_user_created_idx" ON "transactions" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "transactions_provider_ref_idx" ON "transactions" USING btree ("provider_reference");--> statement-breakpoint
CREATE INDEX "transactions_status_idx" ON "transactions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "transfer_attempts_tx_idx" ON "transfer_attempts" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "admin_payin_runs_target_idx" ON "admin_pay_in_runs" USING btree ("target_user_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_actor_created_idx" ON "audit_logs" USING btree ("actor_user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "idempotency_user_scope_key_uidx" ON "idempotency_keys" USING btree ("user_id","scope","key");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_user_dedupe_uidx" ON "notifications" USING btree ("user_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "notifications_user_created_idx" ON "notifications" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "outbox_pending_idx" ON "outbox_events" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "reconciliation_mismatches_run_idx" ON "reconciliation_mismatches" USING btree ("run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_provider_event_key_uidx" ON "webhook_events" USING btree ("provider","event_key");