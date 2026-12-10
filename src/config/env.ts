import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  APP_BASE_URL: z.string().url().default('http://localhost:4000'),
  FRONTEND_BASE_URL: z.string().url().default('http://localhost:3000'),

  DATABASE_URL: z.string().min(1),
  DATABASE_TEST_URL: z.string().optional(),

  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_TTL_MINUTES: z.coerce.number().int().positive().default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(14),
  ENCRYPTION_KEY_HEX: z.string().regex(/^[0-9a-fA-F]{64}$/, 'Must be 64-char hex (32 bytes)'),
  HASH_HMAC_SECRET: z.string().min(16),

  PAYSTACK_SECRET_KEY: z.string().min(1),
  PAYSTACK_BASE_URL: z.string().url().default('https://api.paystack.co'),

  DOJAH_APP_ID: z.string().default(''),
  DOJAH_SECRET_KEY: z.string().default(''),
  DOJAH_PUBLIC_KEY: z.string().default(''),
  DOJAH_BASE_URL: z.string().url().default('https://sandbox.dojah.io'),
  DOJAH_WEBHOOK_SECRET: z.string().default(''),

  EMAIL_PROVIDER: z.enum(['gmail', 'mailtrap', 'console']).default('console'),
  EMAIL_FROM: z.string().min(3).default('PaySplit <no-reply@paysplit.local>'),
  GMAIL_CLIENT_ID: z.string().optional(),
  GMAIL_CLIENT_SECRET: z.string().optional(),
  GMAIL_REFRESH_TOKEN: z.string().optional(),
  GMAIL_SENDER_EMAIL: z.string().optional(),
  MAILTRAP_API_TOKEN: z.string().optional(),
  MAILTRAP_INBOX_ID: z.string().optional(),

  PASS_DVA_FEE_TO_USER: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  PLATFORM_PAYIN_FEE_BPS: z.coerce.bigint().min(0n).max(5000n).default(0n),
  PLATFORM_PAYOUT_FEE_MINOR: z.coerce.bigint().min(0n).default(0n),
  PLATFORM_WALLET_MOVE_FEE_MINOR: z.coerce.bigint().min(0n).default(0n),
  PLATFORM_FEE_CAP_MINOR: z.coerce.bigint().min(0n).default(300000n),
  STAMP_DUTY_MINOR: z.coerce.bigint().min(0n).default(0n),

  SENTRY_DSN: z.string().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type AppEnv = z.infer<typeof envSchema>;

export function parseEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  return envSchema.parse(raw);
}
