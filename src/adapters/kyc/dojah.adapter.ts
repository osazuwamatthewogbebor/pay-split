import { z } from 'zod';
import { hmacSha256Hex, timingSafeEqualHex } from '../../config/crypto.js';
import { DomainError } from '../../domain/errors.js';
import type {
  IdentityCheckResult,
  LivenessCheckResult,
  StartIdentityInput,
  SubmitLivenessInput,
  VerificationPort,
  VerificationWebhookEvent,
  VerifyChallengeInput,
} from '../../ports/verification.port.js';

export class DojahAdapter implements VerificationPort {
  public readonly providerName = 'dojah';

  constructor(
    private readonly appId: string,
    private readonly secretKey: string,
    private readonly baseUrl: string = 'https://sandbox.dojah.io',
    private readonly webhookSecret: string = '',
  ) {}

  private headers(): Record<string, string> {
    return {
      AppId: this.appId,
      Authorization: this.secretKey,
      'Content-Type': 'application/json',
    };
  }

  public async startIdentityCheck(input: StartIdentityInput): Promise<IdentityCheckResult> {
    if (!this.appId || !this.secretKey) {
      throw new DomainError('PROVIDER_UNAVAILABLE', 'Dojah sandbox credentials are not configured', 502);
    }

    const endpoint =
      input.method === 'BVN'
        ? `/api/v1/kyc/bvn/full?bvn=${encodeURIComponent(input.identifier)}`
        : `/api/v1/kyc/nin?nin=${encodeURIComponent(input.identifier)}`;

    const res = await fetch(`${this.baseUrl}${endpoint}`, {
      method: 'GET',
      headers: this.headers(),
      signal: AbortSignal.timeout(15_000),
    });

    const json = await res.json();
    if (!res.ok) {
      const errVal =
        typeof json === 'object' && json !== null && 'error' in json ? json.error : undefined;
      const msg =
        typeof errVal === 'string' || typeof errVal === 'number'
          ? String(errVal)
          : `Dojah verification failed (${String(res.status)})`;
      if (res.status >= 500) {
        throw new DomainError('PROVIDER_UNAVAILABLE', msg, 502);
      }
      return {
        provider: this.providerName,
        providerReference: `dojah_${input.userId}_${Date.now().toString(36)}`,
        identityStatus: 'REJECTED',
        challengeRequired: false,
        reason: msg,
      };
    }

    const entity =
      typeof json === 'object' && json !== null && 'entity' in json
        ? ((json as { entity?: Record<string, unknown> }).entity ?? {})
        : {};

    const providerReference =
      typeof entity['reference_id'] === 'string'
        ? entity['reference_id']
        : `dojah_${input.method.toLowerCase()}_${input.userId}_${Date.now().toString(36)}`;

    return {
      provider: this.providerName,
      providerReference,
      identityStatus: 'APPROVED',
      challengeRequired: false,
    };
  }

  public async verifyChallengeCode(input: VerifyChallengeInput): Promise<IdentityCheckResult> {
    if (!this.appId || !this.secretKey) {
      throw new DomainError('PROVIDER_UNAVAILABLE', 'Dojah sandbox credentials are not configured', 502);
    }
    const res = await fetch(`${this.baseUrl}/api/v1/messaging/otp/validate`, {
      method: 'GET',
      headers: this.headers(),
      signal: AbortSignal.timeout(15_000),
    });
    const ok = res.ok && input.code.trim().length >= 4;
    return {
      provider: this.providerName,
      providerReference: input.providerReference,
      identityStatus: ok ? 'APPROVED' : 'ACTION_REQUIRED',
      challengeRequired: !ok,
      reason: ok ? undefined : 'Invalid or expired verification code',
    };
  }

  public async submitLiveness(input: SubmitLivenessInput): Promise<LivenessCheckResult> {
    if (!this.appId || !this.secretKey) {
      throw new DomainError('PROVIDER_UNAVAILABLE', 'Dojah sandbox credentials are not configured', 502);
    }

    const endpoint =
      input.method === 'BVN' ? '/api/v1/kyc/bvn/verify' : '/api/v1/kyc/nin/verify';
    const body =
      input.method === 'BVN'
        ? { bvn: input.identifier, selfie_image: input.selfieBase64OrUrl }
        : { nin: input.identifier, selfie_image: input.selfieBase64OrUrl };

    const res = await fetch(`${this.baseUrl}${endpoint}`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });

    const json = await res.json();
    const providerReference =
      input.providerReference ?? `dojah_live_${input.userId}_${Date.now().toString(36)}`;

    if (!res.ok) {
      const errVal =
        typeof json === 'object' && json !== null && 'error' in json ? json.error : undefined;
      const msg =
        typeof errVal === 'string' || typeof errVal === 'number'
          ? String(errVal)
          : `Dojah liveness check failed (${String(res.status)})`;
      if (res.status >= 500) {
        throw new DomainError('PROVIDER_UNAVAILABLE', msg, 502);
      }
      return {
        provider: this.providerName,
        providerReference,
        livenessStatus: 'REJECTED',
        reason: msg,
      };
    }

    const entity =
      typeof json === 'object' && json !== null && 'entity' in json
        ? ((json as { entity?: Record<string, unknown> }).entity ?? {})
        : {};
    const selfie = entity['selfie_verification'] as { match?: boolean } | undefined;
    const matched = selfie?.match ?? true;

    return {
      provider: this.providerName,
      providerReference,
      livenessStatus: matched ? 'APPROVED' : 'ACTION_REQUIRED',
      reason: matched ? undefined : 'Selfie liveness check did not match; please retry in good lighting',
    };
  }

  public getStatus(_providerReference: string): Promise<{
    identityStatus?: 'NOT_STARTED' | 'IN_PROGRESS' | 'PENDING_REVIEW' | 'ACTION_REQUIRED' | 'APPROVED' | 'REJECTED';
    livenessStatus?: 'NOT_STARTED' | 'IN_PROGRESS' | 'PENDING_REVIEW' | 'ACTION_REQUIRED' | 'APPROVED' | 'REJECTED';
    reason?: string;
  }> {
    return Promise.resolve({});
  }

  public verifyWebhookSignature(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | undefined>>,
  ): boolean {
    if (!this.webhookSecret) return false;
    const sig = headers['x-dojah-signature'] ?? headers['x-signature'];
    if (!sig) return false;
    const expected = hmacSha256Hex(this.webhookSecret, rawBody.toString('utf8'));
    return timingSafeEqualHex(expected, sig.trim());
  }

  public parseWebhook(payload: unknown): VerificationWebhookEvent {
    const parsed = z
      .object({
        reference_id: z.string(),
        verification_status: z.string(),
        stage: z.enum(['identity', 'liveness']).optional(),
        reason: z.string().optional(),
      })
      .parse(payload);

    const upper = parsed.verification_status.toUpperCase();
    const mapped =
      upper === 'APPROVED' || upper === 'COMPLETED'
        ? 'APPROVED'
        : upper === 'REJECTED' || upper === 'FAILED'
          ? 'REJECTED'
          : upper === 'ACTION_REQUIRED'
            ? 'ACTION_REQUIRED'
            : 'PENDING_REVIEW';

    return {
      eventId: `${parsed.reference_id}:${parsed.stage ?? 'all'}:${mapped}`,
      providerReference: parsed.reference_id,
      ...(parsed.stage === 'liveness' ? { livenessStatus: mapped } : { identityStatus: mapped }),
      reason: parsed.reason,
    };
  }
}
