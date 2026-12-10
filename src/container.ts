import type { Pool } from 'pg';
import { createDatabase, type AppDatabase } from './adapters/db/index.js';
import { createNeonPool } from './adapters/db/pool.js';
import { PdfCsvDocumentAdapter } from './adapters/documents/pdf-csv.adapter.js';
import { ConsoleEmailAdapter } from './adapters/email/console.adapter.js';
import { GmailApiEmailAdapter } from './adapters/email/gmail-api.adapter.js';
import { MailtrapEmailAdapter } from './adapters/email/mailtrap.adapter.js';
import { OutboxWorker } from './adapters/email/outbox-worker.js';
import { DojahAdapter } from './adapters/kyc/dojah.adapter.js';
import { RegionVerificationRouter } from './adapters/kyc/router.js';
import { PaystackAdapter } from './adapters/payments/paystack.adapter.js';
import { RegionPaymentRouter } from './adapters/payments/router.js';
import { AdminService } from './application/admin.service.js';
import { AuditService } from './application/audit.service.js';
import { AuthService } from './application/auth.service.js';
import { BeneficiaryService } from './application/beneficiary.service.js';
import { DashboardService } from './application/dashboard.service.js';
import { KycService } from './application/kyc.service.js';
import { LedgerService } from './application/ledger.service.js';
import { MeService } from './application/me.service.js';
import { NotificationService } from './application/notification.service.js';
import { ReconciliationService } from './application/reconciliation.service.js';
import { SalaryAccountService } from './application/salary-account.service.js';
import { SplitExecutionService } from './application/split-execution.service.js';
import { SplitRuleService } from './application/split-rule.service.js';
import { TransactionService } from './application/transaction.service.js';
import { WalletService } from './application/wallet.service.js';
import type { AppEnv } from './config/env.js';
import { createLogger } from './config/logger.js';
import { InProcessMetrics } from './config/metrics.js';
import { FeeCalculator } from './domain/fees.js';
import { PaySplitScheduler } from './jobs/scheduler.js';
import type { EmailPort } from './ports/email.port.js';
import type { PaymentPort } from './ports/payment.port.js';
import type { VerificationPort } from './ports/verification.port.js';
import { buildApp } from './app.js';

export interface ContainerOverrides {
  db?: AppDatabase;
  pool?: Pool;
  paymentAdapter?: PaymentPort;
  verificationAdapter?: VerificationPort;
  emailAdapter?: EmailPort;
  enableRateLimit?: boolean;
  silentLogs?: boolean;
}

export function buildContainer(env: AppEnv, overrides: ContainerOverrides = {}) {
  const logger = createLogger(
    overrides.silentLogs ? 'silent' : env.LOG_LEVEL,
    env.NODE_ENV === 'production',
  );
  const metrics = new InProcessMetrics();
  const pool = overrides.pool ?? createNeonPool(env.DATABASE_URL);
  const db = overrides.db ?? createDatabase(pool);

  const emailPort: EmailPort =
    overrides.emailAdapter ??
    (env.EMAIL_PROVIDER === 'gmail' &&
    env.GMAIL_CLIENT_ID &&
    env.GMAIL_CLIENT_SECRET &&
    env.GMAIL_REFRESH_TOKEN &&
    env.GMAIL_SENDER_EMAIL
      ? new GmailApiEmailAdapter({
          clientId: env.GMAIL_CLIENT_ID,
          clientSecret: env.GMAIL_CLIENT_SECRET,
          refreshToken: env.GMAIL_REFRESH_TOKEN,
          senderEmail: env.GMAIL_SENDER_EMAIL,
          fromHeader: env.EMAIL_FROM,
        })
      : env.EMAIL_PROVIDER === 'mailtrap' && env.MAILTRAP_API_TOKEN && env.MAILTRAP_INBOX_ID
        ? new MailtrapEmailAdapter(env.MAILTRAP_API_TOKEN, env.MAILTRAP_INBOX_ID, env.EMAIL_FROM)
        : new ConsoleEmailAdapter(logger));

  const outboxWorker = new OutboxWorker(db, emailPort, logger);

  const verificationRouter = new RegionVerificationRouter();
  verificationRouter.register(
    'dojah',
    overrides.verificationAdapter ??
      new DojahAdapter(
        env.DOJAH_APP_ID,
        env.DOJAH_SECRET_KEY,
        env.DOJAH_BASE_URL,
        env.DOJAH_WEBHOOK_SECRET,
      ),
  );

  const paymentRouter = new RegionPaymentRouter();
  paymentRouter.register(
    'paystack',
    overrides.paymentAdapter ?? new PaystackAdapter(env.PAYSTACK_SECRET_KEY, env.PAYSTACK_BASE_URL),
  );

  const feeCalculator = new FeeCalculator({
    currency: 'NGN',
    passDvaFeeToUser: env.PASS_DVA_FEE_TO_USER,
    platformPayInBps: env.PLATFORM_PAYIN_FEE_BPS,
    platformPayoutFeeMinor: env.PLATFORM_PAYOUT_FEE_MINOR,
    platformWalletMoveFeeMinor: env.PLATFORM_WALLET_MOVE_FEE_MINOR,
    platformFeeCapMinor: env.PLATFORM_FEE_CAP_MINOR,
    stampDutyMinor: env.STAMP_DUTY_MINOR,
  });

  const documentPort = new PdfCsvDocumentAdapter();
  const auditService = new AuditService(db);
  const notificationService = new NotificationService(db, outboxWorker, logger);
  const ledgerService = new LedgerService(db);

  const authService = new AuthService(
    db,
    {
      jwtAccessSecret: env.JWT_ACCESS_SECRET,
      jwtAccessTtlMinutes: env.JWT_ACCESS_TTL_MINUTES,
      refreshTokenTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
    },
    ledgerService,
    notificationService,
    auditService,
  );
  const meService = new MeService(db, ledgerService, auditService);
  const kycService = new KycService(
    db,
    verificationRouter,
    env.ENCRYPTION_KEY_HEX,
    env.HASH_HMAC_SECRET,
    notificationService,
    auditService,
  );
  const splitExecutionService = new SplitExecutionService(
    db,
    paymentRouter,
    ledgerService,
    feeCalculator,
    notificationService,
    auditService,
    metrics,
    logger,
  );
  const salaryAccountService = new SalaryAccountService(
    db,
    paymentRouter,
    ledgerService,
    auditService,
    splitExecutionService,
  );
  const walletService = new WalletService(db, ledgerService, feeCalculator, auditService);
  const beneficiaryService = new BeneficiaryService(
    db,
    paymentRouter,
    env.ENCRYPTION_KEY_HEX,
    env.HASH_HMAC_SECRET,
    auditService,
  );
  const splitRuleService = new SplitRuleService(db, ledgerService, feeCalculator, auditService);
  const dashboardService = new DashboardService(db, ledgerService);
  const transactionService = new TransactionService(db, ledgerService, documentPort);
  const reconciliationService = new ReconciliationService(
    db,
    paymentRouter,
    ledgerService,
    splitExecutionService,
    auditService,
  );
  const adminService = new AdminService(
    db,
    paymentRouter,
    ledgerService,
    splitExecutionService,
    feeCalculator,
    auditService,
    metrics,
  );

  const scheduler = new PaySplitScheduler(db, authService, notificationService, logger);

  const app = buildApp({
    db,
    logger,
    metrics,
    jwtAccessSecret: env.JWT_ACCESS_SECRET,
    appBaseUrl: env.APP_BASE_URL,
    enableRateLimit: overrides.enableRateLimit ?? env.NODE_ENV !== 'test',
    paymentRouter,
    feeCalculator,
    authService,
    meService,
    kycService,
    salaryAccountService,
    walletService,
    beneficiaryService,
    splitRuleService,
    splitExecutionService,
    dashboardService,
    transactionService,
    notificationService,
    reconciliationService,
    adminService,
  });

  return {
    app,
    pool,
    db,
    logger,
    outboxWorker,
    scheduler,
    emailPort,
    services: {
      authService,
      meService,
      kycService,
      salaryAccountService,
      walletService,
      beneficiaryService,
      splitRuleService,
      splitExecutionService,
      ledgerService,
      dashboardService,
      transactionService,
      notificationService,
      reconciliationService,
      adminService,
    },
  };
}
