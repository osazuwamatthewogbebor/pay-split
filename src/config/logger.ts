import pino from 'pino';
import { getRequestContext } from './request-context.js';

export const REDACT_PATHS: string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-paystack-signature"]',
  'req.headers["x-dojah-signature"]',
  'password',
  'confirmPassword',
  'currentPassword',
  'newPassword',
  'bvn',
  'nin',
  'identifier',
  'accountNumber',
  'refreshToken',
  'accessToken',
  'secret',
  'otp',
  '*.password',
  '*.confirmPassword',
  '*.currentPassword',
  '*.newPassword',
  '*.bvn',
  '*.nin',
  '*.identifier',
  '*.accountNumber',
  '*.refreshToken',
  '*.accessToken',
  '*.secret',
  '*.otp',
];

export function createLogger(
  level: string,
  isProd: boolean,
  destination?: pino.DestinationStream,
): pino.Logger {
  return pino(
    {
      level,
      redact: {
        paths: REDACT_PATHS,
        censor: '[REDACTED]',
      },
      mixin() {
        const ctx = getRequestContext();
        return ctx ? { requestId: ctx.requestId, userId: ctx.userId } : {};
      },
      ...(isProd || destination
        ? {}
        : {
            transport: {
              target: 'pino-pretty',
              options: { colorize: true, ignore: 'pid,hostname' },
            },
          }),
    },
    destination,
  );
}
