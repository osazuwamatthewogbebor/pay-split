import { DomainError } from './errors.js';

export type FeeFlow =
  | 'PAY_IN_DVA'
  | 'PAY_IN_CHECKOUT'
  | 'BENEFICIARY_PAYOUT'
  | 'WALLET_ALLOCATION'
  | 'WALLET_TO_SALARY';

export type FeeBearer = 'SOURCE_ACCOUNT' | 'SENDER_GROSS_UP' | 'PLATFORM_ABSORBED' | 'NONE';

export interface FeePolicyConfig {
  currency: string;
  passDvaFeeToUser: boolean;
  platformPayInBps: bigint;
  platformPayoutFeeMinor: bigint;
  platformWalletMoveFeeMinor: bigint;
  platformFeeCapMinor?: bigint;
  stampDutyMinor: bigint;
}

export interface FeeBreakdown {
  flow: FeeFlow;
  currency: string;
  principalMinor: bigint;
  providerFeeMinor: bigint;
  platformFeeMinor: bigint;
  totalFeeMinor: bigint;
  grossDebitMinor: bigint;
  netCreditMinor: bigint;
  feeBearer: FeeBearer;
}

const DVA_FEE_BPS = 100n; // 1%
const DVA_FEE_CAP_MINOR = 30_000n; // ₦300

const CHECKOUT_PCT_NUM = 15n; // 1.5%
const CHECKOUT_PCT_DEN = 1000n;
const CHECKOUT_FLAT_MINOR = 10_000n; // ₦100
const CHECKOUT_WAIVER_THRESHOLD_MINOR = 250_000n; // ₦2,500
const CHECKOUT_FEE_CAP_MINOR = 200_000n; // ₦2,000

const PAYOUT_TIER1_MAX_MINOR = 500_000n; // ₦5,000
const PAYOUT_TIER2_MAX_MINOR = 5_000_000n; // ₦50,000
const PAYOUT_STAMP_DUTY_MIN_MINOR = 1_000_000n; // ₦10,000

export function computePaystackDvaFee(grossMinor: bigint): bigint {
  if (grossMinor <= 0n) return 0n;
  const raw = (grossMinor * DVA_FEE_BPS) / 10_000n;
  return raw > DVA_FEE_CAP_MINOR ? DVA_FEE_CAP_MINOR : raw;
}

export function computePaystackCheckoutFee(grossMinor: bigint): bigint {
  if (grossMinor <= 0n) return 0n;
  const flat = grossMinor < CHECKOUT_WAIVER_THRESHOLD_MINOR ? 0n : CHECKOUT_FLAT_MINOR;
  const pct = (grossMinor * CHECKOUT_PCT_NUM) / CHECKOUT_PCT_DEN;
  const total = pct + flat;
  return total > CHECKOUT_FEE_CAP_MINOR ? CHECKOUT_FEE_CAP_MINOR : total;
}

export function computePaystackPayoutFee(principalMinor: bigint, stampDutyMinor: bigint): bigint {
  if (principalMinor <= 0n) return 0n;
  let base: bigint;
  if (principalMinor <= PAYOUT_TIER1_MAX_MINOR) {
    base = 1_000n; // ₦10
  } else if (principalMinor <= PAYOUT_TIER2_MAX_MINOR) {
    base = 2_500n; // ₦25
  } else {
    base = 5_000n; // ₦50
  }
  const stampDuty = principalMinor >= PAYOUT_STAMP_DUTY_MIN_MINOR ? stampDutyMinor : 0n;
  return base + stampDuty;
}

function assertPositiveAmount(amountMinor: bigint): void {
  if (amountMinor <= 0n) {
    throw new DomainError('VALIDATION_ERROR', 'Amount must be greater than zero', 400);
  }
}

export class FeeCalculator {
  private readonly policy: FeePolicyConfig;

  constructor(policy: FeePolicyConfig) {
    this.policy = policy;
  }

  public getPolicy(): FeePolicyConfig {
    return this.policy;
  }

  public quoteInboundDva(grossReceivedMinor: bigint): FeeBreakdown {
    assertPositiveAmount(grossReceivedMinor);
    const providerFeeMinor = computePaystackDvaFee(grossReceivedMinor);
    const rawPlatformFee = (grossReceivedMinor * this.policy.platformPayInBps) / 10_000n;
    const platformFeeMinor =
      (this.policy.platformFeeCapMinor ?? 0n) > 0n && rawPlatformFee > (this.policy.platformFeeCapMinor ?? 0n)
        ? (this.policy.platformFeeCapMinor ?? 0n)
        : rawPlatformFee;
    const totalFeeMinor = providerFeeMinor + platformFeeMinor;

    const netCreditMinor = this.policy.passDvaFeeToUser
      ? grossReceivedMinor - totalFeeMinor
      : grossReceivedMinor - platformFeeMinor;

    if (netCreditMinor <= 0n) {
      throw new DomainError('VALIDATION_ERROR', 'Deposit too small to cover fees', 400);
    }

    return {
      flow: 'PAY_IN_DVA',
      currency: this.policy.currency,
      principalMinor: grossReceivedMinor,
      providerFeeMinor,
      platformFeeMinor,
      totalFeeMinor,
      grossDebitMinor: grossReceivedMinor,
      netCreditMinor,
      feeBearer: this.policy.passDvaFeeToUser ? 'SOURCE_ACCOUNT' : 'PLATFORM_ABSORBED',
    };
  }

  public quoteInboundCheckoutGrossUp(targetPrincipalMinor: bigint): FeeBreakdown {
    assertPositiveAmount(targetPrincipalMinor);
    const rawPlatformFee = (targetPrincipalMinor * this.policy.platformPayInBps) / 10_000n;
    const platformFeeMinor =
      (this.policy.platformFeeCapMinor ?? 0n) > 0n && rawPlatformFee > (this.policy.platformFeeCapMinor ?? 0n)
        ? (this.policy.platformFeeCapMinor ?? 0n)
        : rawPlatformFee;
    const targetNet = targetPrincipalMinor + platformFeeMinor;

    const denom = CHECKOUT_PCT_DEN - CHECKOUT_PCT_NUM; // 985n
    let gross = (targetNet * CHECKOUT_PCT_DEN + (denom - 1n)) / denom;

    if (gross >= CHECKOUT_WAIVER_THRESHOLD_MINOR) {
      gross = ((targetNet + CHECKOUT_FLAT_MINOR) * CHECKOUT_PCT_DEN + (denom - 1n)) / denom;
    }

    if (computePaystackCheckoutFee(gross) >= CHECKOUT_FEE_CAP_MINOR) {
      gross = targetNet + CHECKOUT_FEE_CAP_MINOR;
    }

    while (gross - computePaystackCheckoutFee(gross) < targetNet) {
      gross += 1n;
    }

    const providerFeeMinor = computePaystackCheckoutFee(gross);
    return {
      flow: 'PAY_IN_CHECKOUT',
      currency: this.policy.currency,
      principalMinor: targetPrincipalMinor,
      providerFeeMinor,
      platformFeeMinor,
      totalFeeMinor: providerFeeMinor + platformFeeMinor,
      grossDebitMinor: gross,
      netCreditMinor: targetPrincipalMinor,
      feeBearer: 'SENDER_GROSS_UP',
    };
  }

  public quoteBeneficiaryPayout(principalMinor: bigint): FeeBreakdown {
    assertPositiveAmount(principalMinor);
    const providerFeeMinor = computePaystackPayoutFee(principalMinor, this.policy.stampDutyMinor);
    const rawPlatformFee = this.policy.platformPayoutFeeMinor;
    const platformFeeMinor =
      (this.policy.platformFeeCapMinor ?? 0n) > 0n && rawPlatformFee > (this.policy.platformFeeCapMinor ?? 0n)
        ? (this.policy.platformFeeCapMinor ?? 0n)
        : rawPlatformFee;
    const totalFeeMinor = providerFeeMinor + platformFeeMinor;

    return {
      flow: 'BENEFICIARY_PAYOUT',
      currency: this.policy.currency,
      principalMinor,
      providerFeeMinor,
      platformFeeMinor,
      totalFeeMinor,
      grossDebitMinor: principalMinor + totalFeeMinor,
      netCreditMinor: principalMinor,
      feeBearer: 'SOURCE_ACCOUNT',
    };
  }

  public quoteWalletAllocation(principalMinor: bigint): FeeBreakdown {
    assertPositiveAmount(principalMinor);
    return {
      flow: 'WALLET_ALLOCATION',
      currency: this.policy.currency,
      principalMinor,
      providerFeeMinor: 0n,
      platformFeeMinor: 0n,
      totalFeeMinor: 0n,
      grossDebitMinor: principalMinor,
      netCreditMinor: principalMinor,
      feeBearer: 'NONE',
    };
  }

  public quoteWalletToSalary(principalMinor: bigint): FeeBreakdown {
    assertPositiveAmount(principalMinor);
    const rawPlatformFee = this.policy.platformWalletMoveFeeMinor;
    const platformFeeMinor =
      (this.policy.platformFeeCapMinor ?? 0n) > 0n && rawPlatformFee > (this.policy.platformFeeCapMinor ?? 0n)
        ? (this.policy.platformFeeCapMinor ?? 0n)
        : rawPlatformFee;
    return {
      flow: 'WALLET_TO_SALARY',
      currency: this.policy.currency,
      principalMinor,
      providerFeeMinor: 0n,
      platformFeeMinor,
      totalFeeMinor: platformFeeMinor,
      grossDebitMinor: principalMinor + platformFeeMinor,
      netCreditMinor: principalMinor,
      feeBearer: platformFeeMinor > 0n ? 'SOURCE_ACCOUNT' : 'NONE',
    };
  }
}
