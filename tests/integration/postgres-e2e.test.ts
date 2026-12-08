import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { createDatabase } from '../../src/adapters/db/index.js';
import { createNeonPool } from '../../src/adapters/db/pool.js';
import { authTokens, users } from '../../src/adapters/db/schema/index.js';
import { ConsoleEmailAdapter } from '../../src/adapters/email/console.adapter.js';
import { hmacSha512Hex } from '../../src/config/crypto.js';
import { parseEnv } from '../../src/config/env.js';
import { buildContainer } from '../../src/container.js';
import type {
  PaymentPort,
  TransferResult,
  VerifiedProviderTransaction,
} from '../../src/ports/payment.port.js';
import type { VerificationPort } from '../../src/ports/verification.port.js';

const testDbUrl = process.env['DATABASE_TEST_URL'];

const dataEnvelope = <T extends z.ZodTypeAny>(schema: T) =>
  z.object({ success: z.literal(true), data: schema });

describe.skipIf(!testDbUrl)('Postgres E2E Financial & Concurrency Suite', () => {
  it('runs end-to-end onboarding, KYC, DVA, split execution, webhook replay, and balanced ledger verification', async () => {
    if (!testDbUrl) return;
    const env = parseEnv({
      ...process.env,
      DATABASE_URL: testDbUrl,
      JWT_ACCESS_SECRET: 'e2e_jwt_secret_at_least_32_characters_long_999',
      ENCRYPTION_KEY_HEX: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      HASH_HMAC_SECRET: 'e2e_hmac_secret_12345',
      PAYSTACK_SECRET_KEY: 'sk_test_e2e_secret',
    });

    const pool = createNeonPool(env.DATABASE_URL);
    const db = createDatabase(pool);
    const emailAdapter = new ConsoleEmailAdapter();

    const fakeVerification: VerificationPort = {
      providerName: 'dojah',
      startIdentityCheck: () =>
        Promise.resolve({
          provider: 'dojah',
          providerReference: 'dojah_ref_1',
          identityStatus: 'APPROVED',
          challengeRequired: false,
        }),
      verifyChallengeCode: () =>
        Promise.resolve({
          provider: 'dojah',
          providerReference: 'dojah_ref_1',
          identityStatus: 'APPROVED',
          challengeRequired: false,
        }),
      submitLiveness: () =>
        Promise.resolve({
          provider: 'dojah',
          providerReference: 'dojah_ref_1',
          livenessStatus: 'APPROVED',
        }),
      getStatus: () => Promise.resolve({ identityStatus: 'APPROVED', livenessStatus: 'APPROVED' }),
      verifyWebhookSignature: () => true,
      parseWebhook: () => ({ eventId: 'e1', providerReference: 'dojah_ref_1' }),
    };

    const txStore = new Map<string, VerifiedProviderTransaction>();
    const trfStore = new Map<string, TransferResult>();

    const fakePayment: PaymentPort = {
      providerName: 'paystack',
      listBanks: () =>
        Promise.resolve([
          { name: 'Zenith Bank', code: '057', slug: 'zenith-bank', currency: 'NGN', type: 'nuban' },
        ]),
      resolveBankAccount: (bankCode, accountNumber) =>
        Promise.resolve({ bankCode, accountNumber, accountName: 'Mom Account' }),
      createTransferRecipient: () =>
        Promise.resolve({
          recipientCode: 'RCP_e2e_1',
          accountName: 'Mom Account',
          bankName: 'Zenith Bank',
        }),
      provisionVirtualAccount: (inp) =>
        Promise.resolve({
          provider: 'paystack',
          customerCode: 'CUS_e2e_1',
          accountId: 'DVA_1',
          accountNumber: '9990001112',
          accountName: `${inp.firstName} ${inp.lastName}`,
          bankName: 'Test Bank',
          bankCode: 'test-bank',
          status: 'PROVISIONED',
        }),
      requeryVirtualAccount: () => Promise.resolve(),
      initiateSandboxBankCharge: (p) => {
        txStore.set(p.reference, {
          providerReference: p.reference,
          status: 'success',
          amountMinor: p.amountMinor,
          feesMinor: 200_000n,
          currency: 'NGN',
          channel: 'bank',
          paidAt: new Date(),
          metadata: p.metadata,
        });
        return Promise.resolve({ providerReference: p.reference, status: 'success' });
      },
      initializeCheckoutPayIn: (p) =>
        Promise.resolve({
          providerReference: p.reference,
          status: 'pending',
          authorizationUrl: 'https://paystack.test/checkout',
        }),
      verifyTransaction: (ref) => {
        const found = txStore.get(ref);
        if (!found) return Promise.reject(new Error(`Missing tx ${ref}`));
        return Promise.resolve(found);
      },
      initiateTransfer: (inp) => {
        const res: TransferResult = {
          providerReference: inp.reference,
          transferCode: 'TRF_code_1',
          status: 'pending',
          raw: { status: 'pending' },
        };
        trfStore.set(inp.reference, res);
        return Promise.resolve(res);
      },
      verifyTransfer: (ref) => {
        const found = trfStore.get(ref);
        if (!found) return Promise.reject(new Error(`Missing transfer ${ref}`));
        return Promise.resolve(found);
      },
      listTransactions: () => Promise.resolve([...txStore.values()]),
      listTransfers: () => Promise.resolve([...trfStore.values()]),
      verifyWebhookSignature: (raw, sig) =>
        sig !== undefined && hmacSha512Hex('sk_test_e2e_secret', raw) === sig,
      parseWebhook: (payload) => {
        const p = payload as { event: string; data: { id: string; reference: string } };
        if (p.event === 'charge.success') {
          return {
            kind: 'CHARGE_SUCCESS',
            eventKey: `${p.event}:${p.data.id}`,
            reference: p.data.reference,
          };
        }
        return { kind: 'IGNORED', eventKey: `${p.event}:${p.data.id}`, eventType: p.event };
      },
    };

    const container = buildContainer(env, {
      db,
      pool,
      paymentAdapter: fakePayment,
      verificationAdapter: fakeVerification,
      emailAdapter,
      enableRateLimit: false,
      silentLogs: true,
    });

    const email = `e2e_${String(Date.now())}@paysplit.test`;
    const reg = await request(container.app).post('/api/v1/auth/register').send({
      firstName: 'Ada',
      lastName: 'Lovelace',
      email,
      password: 'Password123',
      confirmPassword: 'Password123',
    });
    expect(reg.status).toBe(201);

    await container.outboxWorker.drain();
    const lastEmail = emailAdapter.sent.at(-1);
    const otpMatch = lastEmail?.text.match(/\b(\d{6})\b/);
    const otpCode = otpMatch?.[1];
    expect(otpCode).toBeDefined();

    const verify = await request(container.app)
      .post('/api/v1/auth/verify-email')
      .send({ email, code: otpCode });
    expect(verify.status).toBe(200);

    const login = await request(container.app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'Password123' });
    expect(login.status).toBe(200);
    const loginParsed = dataEnvelope(z.object({ accessToken: z.string() })).parse(login.body);
    const token = loginParsed.data.accessToken;

    await request(container.app)
      .patch('/api/v1/me/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ countryCode: 'NG', phoneNumber: '+2348034567890' })
      .expect(200);

    await request(container.app)
      .post('/api/v1/kyc/identity')
      .set('Authorization', `Bearer ${token}`)
      .send({ method: 'BVN', identifier: '22234918239' })
      .expect(200);

    await request(container.app)
      .post('/api/v1/kyc/liveness')
      .set('Authorization', `Bearer ${token}`)
      .send({ selfieBase64OrUrl: 'data:image/png;base64,AAAA' })
      .expect(200);

    await request(container.app)
      .post('/api/v1/salary-account/provision')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const wRes = await request(container.app)
      .post('/api/v1/wallets')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Savings', category: 'SAVINGS', targetAmountMinor: '50000000' })
      .expect(201);
    const walletId = dataEnvelope(z.object({ id: z.string() })).parse(wRes.body).data.id;

    const rRes = await request(container.app)
      .post('/api/v1/split-rules')
      .set('Authorization', `Bearer ${token}`)
      .send({
        ruleName: 'Save 200k',
        destinationType: 'WALLET',
        destinationId: walletId,
        allocationMethod: 'FIXED',
        allocationValue: '20000000',
        priority: 1,
      })
      .expect(201);
    const ruleId = dataEnvelope(z.object({ rule: z.object({ id: z.string() }) })).parse(rRes.body)
      .data.rule.id;

    await request(container.app)
      .post(`/api/v1/split-rules/${ruleId}/activate`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    txStore.set('DVA_E2E_REF_1', {
      providerReference: 'DVA_E2E_REF_1',
      status: 'success',
      amountMinor: 60_000_000n,
      feesMinor: 30_000n,
      currency: 'NGN',
      channel: 'dedicated_nuban',
      accountNumber: '9990001112',
      paidAt: new Date(),
      metadata: {},
    });

    const whPayload = JSON.stringify({
      event: 'charge.success',
      data: { id: 'evt_e2e_1', reference: 'DVA_E2E_REF_1' },
    });
    const sig = hmacSha512Hex('sk_test_e2e_secret', Buffer.from(whPayload));

    const [wh1, wh2] = await Promise.all([
      request(container.app)
        .post('/api/v1/webhooks/paystack')
        .set('Content-Type', 'application/json')
        .set('x-paystack-signature', sig)
        .send(whPayload),
      request(container.app)
        .post('/api/v1/webhooks/paystack')
        .set('Content-Type', 'application/json')
        .set('x-paystack-signature', sig)
        .send(whPayload),
    ]);
    expect(wh1.status).toBe(200);
    expect(wh2.status).toBe(200);

    const dash = await request(container.app)
      .get('/api/v1/dashboard')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const dashData = dataEnvelope(
      z.object({
        summary: z.object({
          salaryReceivedForPeriodMinor: z.string(),
          totalWalletBalanceMinor: z.string(),
          salaryRemainingMinor: z.string(),
        }),
      }),
    ).parse(dash.body).data;

    expect(dashData.summary.salaryReceivedForPeriodMinor).toBe('60000000');
    expect(dashData.summary.totalWalletBalanceMinor).toBe('20000000');
    expect(dashData.summary.salaryRemainingMinor).toBe('40000000');

    const ledgerCheck = await container.services.ledgerService.verifyGlobalLedgerBalance();
    expect(ledgerCheck.balanced).toBe(true);
    await db.execute(sql`SELECT 1`);
    await db.delete(authTokens);
    await db.delete(users);
    await pool.end();
  });
});
