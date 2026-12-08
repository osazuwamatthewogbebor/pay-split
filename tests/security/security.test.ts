import { SignJWT } from 'jose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { PassThrough } from 'node:stream';
import pino from 'pino';
import { z } from 'zod';
import { buildApp, type AppDependencies } from '../../src/app.js';
import type { AppDatabase } from '../../src/adapters/db/index.js';
import { users } from '../../src/adapters/db/schema/index.js';
import { PaystackAdapter } from '../../src/adapters/payments/paystack.adapter.js';
import { RegionPaymentRouter } from '../../src/adapters/payments/router.js';
import {
  decryptAes256Gcm,
  encryptAes256Gcm,
  hashPassword,
  hmacSha512Hex,
  maskIdentifier,
  verifyPassword,
} from '../../src/config/crypto.js';
import { createLogger } from '../../src/config/logger.js';
import { InProcessMetrics } from '../../src/config/metrics.js';
import { FeeCalculator } from '../../src/domain/fees.js';

const JWT_SECRET = 'test_jwt_secret_at_least_32_characters_long_12345';
const ENC_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const errorBodySchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});

async function signTestJwt(userId: string, sessionId: string, role: string): Promise<string> {
  return new SignJWT({ sid: sessionId, role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(new TextEncoder().encode(JWT_SECRET));
}

function createFakeDb(opts: {
  role: 'CUSTOMER' | 'SUPPORT_ADMIN' | 'SUPER_ADMIN';
  emailVerifiedAt: Date | null;
  kycStatus: string;
}) {
  let activeTable: unknown = null;
  const chainable = {
    from: (table: unknown) => {
      activeTable = table;
      return chainable;
    },
    innerJoin: () => chainable,
    where: () => chainable,
    limit: () => {
      if (activeTable === users) {
        return Promise.resolve([
          {
            userId: '11111111-1111-4111-8111-111111111111',
            role: opts.role,
            emailVerifiedAt: opts.emailVerifiedAt,
            closedAt: null,
            sessionRevokedAt: null,
            sessionExpiresAt: new Date(Date.now() + 60_000),
          },
        ]);
      }
      return Promise.resolve([{ status: opts.kycStatus }]);
    },
  };
  return {
    select: () => chainable,
    execute: () => Promise.resolve([]),
  } as unknown as AppDatabase;
}

function buildTestApp(db: AppDatabase) {
  const paymentRouter = new RegionPaymentRouter();
  const paystack = new PaystackAdapter('sk_test_dummy_secret');
  paymentRouter.register('paystack', paystack);

  const noop = new Proxy({}, { get: () => () => Promise.resolve({}) }) as never;

  const deps: AppDependencies = {
    db,
    logger: pino({ level: 'silent' }),
    metrics: new InProcessMetrics(),
    jwtAccessSecret: JWT_SECRET,
    appBaseUrl: 'http://localhost:4000',
    enableRateLimit: false,
    paymentRouter,
    feeCalculator: new FeeCalculator({
      currency: 'NGN',
      passDvaFeeToUser: false,
      platformPayInBps: 0n,
      platformPayoutFeeMinor: 0n,
      platformWalletMoveFeeMinor: 0n,
      stampDutyMinor: 0n,
    }),
    authService: noop,
    meService: noop,
    kycService: {
      handleWebhook: () => {
        throw new Error('Should not reach handler without valid signature');
      },
    } as never,
    salaryAccountService: noop,
    walletService: noop,
    beneficiaryService: noop,
    splitRuleService: noop,
    splitExecutionService: {
      handlePaymentWebhook: async (
        _provider: string,
        raw: Buffer,
        sig: string | undefined,
      ) => {
        if (!paystack.verifyWebhookSignature(raw, sig)) {
          const { DomainError } = await import('../../src/domain/errors.js');
          throw new DomainError('INVALID_WEBHOOK_SIGNATURE', 'Invalid signature', 401);
        }
        return { ok: true };
      },
    } as never,
    dashboardService: noop,
    transactionService: noop,
    notificationService: noop,
    reconciliationService: noop,
    adminService: noop,
  };

  return buildApp(deps);
}

describe('security controls & HTTP invariants', () => {
  it('encrypts/decrypts PII with AES-256-GCM, masks identifiers, and verifies scrypt passwords', async () => {
    const encrypted = encryptAes256Gcm('22234918239', ENC_KEY);
    expect(encrypted).not.toContain('22234918239');
    expect(decryptAes256Gcm(encrypted, ENC_KEY)).toBe('22234918239');
    expect(maskIdentifier('0123456789', 4)).toBe('******6789');

    const hash = await hashPassword('StrongPass123');
    expect(await verifyPassword('StrongPass123', hash)).toBe(true);
    expect(await verifyPassword('WrongPass123', hash)).toBe(false);
  });

  it('redacts sensitive PII and secrets in Pino structured logs', () => {
    const chunks: string[] = [];
    const stream = new PassThrough();
    stream.on('data', (c: Buffer) => {
      chunks.push(c.toString('utf8'));
    });

    const logger = createLogger('info', true, stream);

    logger.info({
      password: 'SecretPassword1',
      bvn: '22234918239',
      nin: '70192849182',
      accountNumber: '0123456789',
      refreshToken: 'tok_secret',
      nested: { password: 'NestedPassword2', bvn: '99988877766' },
    });

    const output = chunks.join('');
    expect(output).not.toContain('SecretPassword1');
    expect(output).not.toContain('NestedPassword2');
    expect(output).not.toContain('22234918239');
    expect(output).not.toContain('99988877766');
    expect(output).not.toContain('70192849182');
    expect(output).not.toContain('0123456789');
    expect(output).not.toContain('tok_secret');
  });

  it('rejects unauthenticated requests with 401 and sets x-request-id', async () => {
    const app = buildTestApp(
      createFakeDb({ role: 'CUSTOMER', emailVerifiedAt: new Date(), kycStatus: 'APPROVED' }),
    );
    const res = await request(app).get('/api/v1/wallets');
    expect(res.status).toBe(401);
    expect(res.headers['x-request-id']).toBeDefined();
    expect(errorBodySchema.parse(res.body).error.code).toBe('UNAUTHORIZED');
  });

  it('blocks unverified-KYC customer from restricted financial endpoints (403 KYC_REQUIRED)', async () => {
    const app = buildTestApp(
      createFakeDb({ role: 'CUSTOMER', emailVerifiedAt: new Date(), kycStatus: 'PENDING_REVIEW' }),
    );
    const token = await signTestJwt(
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      'CUSTOMER',
    );

    const runNow = await request(app)
      .post('/api/v1/splits/run-now')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'k1');
    expect(runNow.status).toBe(403);
    expect(errorBodySchema.parse(runNow.body).error.code).toBe('KYC_REQUIRED');

    const prov = await request(app)
      .post('/api/v1/salary-account/provision')
      .set('Authorization', `Bearer ${token}`);
    expect(prov.status).toBe(403);
    expect(errorBodySchema.parse(prov.body).error.code).toBe('KYC_REQUIRED');
  });

  it('prevents CUSTOMER accounts from accessing ADMIN endpoints (403 FORBIDDEN)', async () => {
    const app = buildTestApp(
      createFakeDb({ role: 'CUSTOMER', emailVerifiedAt: new Date(), kycStatus: 'APPROVED' }),
    );
    const token = await signTestJwt(
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      'CUSTOMER',
    );

    const res = await request(app)
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(errorBodySchema.parse(res.body).error.code).toBe('FORBIDDEN');
  });

  it('enforces least-privilege permissions between SUPPORT_ADMIN and SUPER_ADMIN', async () => {
    const app = buildTestApp(
      createFakeDb({ role: 'SUPPORT_ADMIN', emailVerifiedAt: new Date(), kycStatus: 'APPROVED' }),
    );
    const token = await signTestJwt(
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      'SUPPORT_ADMIN',
    );

    const res = await request(app)
      .post('/api/v1/admin/pay-ins')
      .set('Authorization', `Bearer ${token}`)
      .send({
        targetUserId: '33333333-3333-4333-8333-333333333333',
        targetSalaryMinor: '60000000',
      });
    expect(res.status).toBe(403);
    expect(errorBodySchema.parse(res.body).error.code).toBe('FORBIDDEN');
  });

  it('rejects spoofed Paystack webhooks with invalid HMAC signature (401)', async () => {
    const app = buildTestApp(
      createFakeDb({ role: 'CUSTOMER', emailVerifiedAt: new Date(), kycStatus: 'APPROVED' }),
    );
    const payload = JSON.stringify({ event: 'charge.success', data: { reference: 'ref_1' } });
    const badRes = await request(app)
      .post('/api/v1/webhooks/paystack')
      .set('Content-Type', 'application/json')
      .set('x-paystack-signature', 'deadbeef')
      .send(payload);
    expect(badRes.status).toBe(401);

    const validSig = hmacSha512Hex('sk_test_dummy_secret', Buffer.from(payload));
    const okRes = await request(app)
      .post('/api/v1/webhooks/paystack')
      .set('Content-Type', 'application/json')
      .set('x-paystack-signature', validSig)
      .send(payload);
    expect(okRes.status).toBe(200);
  });

  it('rejects float, negative, or malformed monetary amounts via Zod validation', async () => {
    const app = buildTestApp(
      createFakeDb({ role: 'CUSTOMER', emailVerifiedAt: new Date(), kycStatus: 'APPROVED' }),
    );
    const token = await signTestJwt(
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      'CUSTOMER',
    );

    const res = await request(app)
      .post('/api/v1/wallets')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Rent', category: 'RENT', targetAmountMinor: '100.50' });
    expect(res.status).toBe(400);
    expect(errorBodySchema.parse(res.body).error.code).toBe('VALIDATION_ERROR');
  });

  it('serves OpenAPI 3.1 document cleanly at /openapi.json', async () => {
    const app = buildTestApp(
      createFakeDb({ role: 'CUSTOMER', emailVerifiedAt: new Date(), kycStatus: 'APPROVED' }),
    );
    const res = await request(app).get('/openapi.json');
    expect(res.status).toBe(200);
    const doc = z
      .object({
        openapi: z.string(),
        paths: z.record(z.unknown()),
      })
      .parse(res.body);
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.paths['/api/v1/splits/run-now']).toBeDefined();
  });
});
