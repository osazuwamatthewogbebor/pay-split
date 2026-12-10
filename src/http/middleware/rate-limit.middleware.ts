import rateLimit from 'express-rate-limit';

const rateLimitBody = {
  success: false,
  error: {
    code: 'RATE_LIMITED',
    message: 'Too many requests. Please wait a moment and try again.',
  },
};

export function createRateLimiters(enabled = true) {
  if (!enabled) {
    const noop = (_req: unknown, _res: unknown, next: () => void) => {
      next();
    };
    return {
      authLimiter: noop,
      kycLookupLimiter: noop,
      financialLimiter: noop,
      generalLimiter: noop,
    };
  }

  return {
    authLimiter: rateLimit({
      windowMs: 15 * 60_000,
      limit: 15,
      standardHeaders: true,
      legacyHeaders: false,
      message: rateLimitBody,
    }),
    kycLookupLimiter: rateLimit({
      windowMs: 15 * 60_000,
      limit: 25,
      standardHeaders: true,
      legacyHeaders: false,
      message: rateLimitBody,
    }),
    financialLimiter: rateLimit({
      windowMs: 15 * 60_000,
      limit: 30,
      standardHeaders: true,
      legacyHeaders: false,
      message: rateLimitBody,
    }),
    generalLimiter: rateLimit({
      windowMs: 60_000,
      limit: 120,
      standardHeaders: true,
      legacyHeaders: false,
      skip: (req) =>
        req.path === '/health' ||
        req.path === '/health/ready' ||
        req.path.startsWith('/api/v1/webhooks'),
      message: rateLimitBody,
    }),
  };
}
