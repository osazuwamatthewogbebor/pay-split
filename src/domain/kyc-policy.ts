export type KycSubStatus =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'PENDING_REVIEW'
  | 'ACTION_REQUIRED'
  | 'APPROVED'
  | 'REJECTED';

export type KycOverallStatus = KycSubStatus | 'REVERIFICATION_REQUIRED';

export type KycTier = 'TIER_0' | 'TIER_1';

export interface TierLimits {
  singleTransferMaxMinor: bigint;
  dailyTransferMaxMinor: bigint;
}

export function computeOverallKycStatus(
  identityStatus: KycSubStatus,
  livenessStatus: KycSubStatus,
): KycOverallStatus {
  if (identityStatus === 'REJECTED' || livenessStatus === 'REJECTED') {
    return 'REJECTED';
  }
  if (identityStatus === 'ACTION_REQUIRED' || livenessStatus === 'ACTION_REQUIRED') {
    return 'ACTION_REQUIRED';
  }
  if (identityStatus === 'APPROVED' && livenessStatus === 'APPROVED') {
    return 'APPROVED';
  }
  if (identityStatus === 'PENDING_REVIEW' || livenessStatus === 'PENDING_REVIEW') {
    return 'PENDING_REVIEW';
  }
  if (identityStatus === 'NOT_STARTED' && livenessStatus === 'NOT_STARTED') {
    return 'NOT_STARTED';
  }
  return 'IN_PROGRESS';
}

export function isFinanciallyEligible(params: {
  emailVerified: boolean;
  kycStatus: KycOverallStatus;
}): boolean {
  return params.emailVerified && params.kycStatus === 'APPROVED';
}

export function getTierLimits(tier: KycTier, _currency: string): TierLimits {
  if (tier === 'TIER_0') {
    return {
      singleTransferMaxMinor: 0n,
      dailyTransferMaxMinor: 0n,
    };
  }
  return {
    singleTransferMaxMinor: 500_000_000n, // ₦5,000,000
    dailyTransferMaxMinor: 1_000_000_000n, // ₦10,000,000
  };
}
