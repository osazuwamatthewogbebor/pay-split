import type { KycSubStatus } from '../domain/kyc-policy.js';

export type KycIdentityMethod =
  | 'BVN'
  | 'NIN'
  | 'PASSPORT'
  | 'DRIVERS_LICENSE'
  | 'NATIONAL_ID';

export interface StartIdentityInput {
  userId: string;
  countryCode: string;
  method: KycIdentityMethod;
  identifier: string;
  firstName: string;
  lastName: string;
  dateOfBirth?: string;
}

export interface IdentityCheckResult {
  provider: string;
  providerReference: string;
  identityStatus: KycSubStatus;
  challengeRequired: boolean;
  challengeHint?: string;
  reason?: string;
}

export interface VerifyChallengeInput {
  providerReference: string;
  code: string;
}

export interface SubmitLivenessInput {
  userId: string;
  providerReference?: string;
  selfieBase64OrUrl: string;
  method: KycIdentityMethod;
  identifier: string;
}

export interface LivenessCheckResult {
  provider: string;
  providerReference: string;
  livenessStatus: KycSubStatus;
  reason?: string;
}

export interface VerificationWebhookEvent {
  eventId: string;
  providerReference: string;
  identityStatus?: KycSubStatus;
  livenessStatus?: KycSubStatus;
  reason?: string;
}

export interface VerificationPort {
  readonly providerName: string;
  startIdentityCheck(input: StartIdentityInput): Promise<IdentityCheckResult>;
  verifyChallengeCode(input: VerifyChallengeInput): Promise<IdentityCheckResult>;
  submitLiveness(input: SubmitLivenessInput): Promise<LivenessCheckResult>;
  getStatus(providerReference: string): Promise<{
    identityStatus?: KycSubStatus;
    livenessStatus?: KycSubStatus;
    reason?: string;
  }>;
  verifyWebhookSignature(rawBody: Buffer, headers: Readonly<Record<string, string | undefined>>): boolean;
  parseWebhook(payload: unknown): VerificationWebhookEvent;
}
