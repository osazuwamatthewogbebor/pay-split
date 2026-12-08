export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'TOKEN_EXPIRED'
  | 'FORBIDDEN'
  | 'EMAIL_NOT_VERIFIED'
  | 'KYC_REQUIRED'
  | 'RATE_LIMITED'
  | 'VALIDATION_ERROR'
  | 'CONFLICT'
  | 'RULE_ALREADY_EXISTS'
  | 'PERCENTAGE_CAP_EXCEEDED'
  | 'WALLET_NOT_EMPTY'
  | 'CROSS_CURRENCY_UNSUPPORTED'
  | 'USER_NOT_ELIGIBLE_FOR_PAYIN'
  | 'IDEMPOTENCY_CONFLICT'
  | 'RECEIPT_NOT_AVAILABLE'
  | 'INSUFFICIENT_FUNDS'
  | 'LEDGER_IMBALANCE'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_TIMEOUT_UNCERTAIN'
  | 'KYC_REGION_UNSUPPORTED'
  | 'INVALID_WEBHOOK_SIGNATURE'
  | 'NOT_FOUND'
  | 'INTERNAL_ERROR';

export class DomainError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    statusCode = 400,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}
