import { describe, expect, it } from 'vitest';
import { FeeCalculator, type FeePolicyConfig } from '../../../src/domain/fees.js';

const defaultPolicy: FeePolicyConfig = {
  currency: 'NGN',
  passDvaFeeToUser: false,
  platformPayInBps: 0n,
  platformPayoutFeeMinor: 0n,
  platformWalletMoveFeeMinor: 0n,
  stampDutyMinor: 0n,
};

describe('FeeCalculator', () => {
  it('computes Paystack DVA inbound fee (1% capped at ₦300) and respects absorb vs pass-through', () => {
    const absorbCalc = new FeeCalculator(defaultPolicy);
    const smallDva = absorbCalc.quoteInboundDva(1_000_000n); // ₦10,000
    expect(smallDva.providerFeeMinor).toBe(10_000n); // ₦100
    expect(smallDva.netCreditMinor).toBe(1_000_000n); // absorbed by platform

    const largeDva = absorbCalc.quoteInboundDva(60_000_000n); // ₦600,000
    expect(largeDva.providerFeeMinor).toBe(30_000n); // capped at ₦300
    expect(largeDva.netCreditMinor).toBe(60_000_000n);

    const passCalc = new FeeCalculator({ ...defaultPolicy, passDvaFeeToUser: true });
    const passed = passCalc.quoteInboundDva(60_000_000n);
    expect(passed.providerFeeMinor).toBe(30_000n);
    expect(passed.netCreditMinor).toBe(59_970_000n);
  });

  it('computes Paystack Checkout gross-up including platform fee and respects ₦2,500 waiver and ₦2,000 cap', () => {
    const calc = new FeeCalculator({ ...defaultPolicy, platformPayInBps: 100n }); // 1% platform fee

    // Small target below ₦2,500 waiver: ₦1,000 principal -> ₦10 platform fee -> targetNet = ₦1,010
    const small = calc.quoteInboundCheckoutGrossUp(100_000n);
    expect(small.platformFeeMinor).toBe(1_000n);
    expect(small.netCreditMinor).toBe(100_000n);
    expect(small.grossDebitMinor - small.providerFeeMinor).toBeGreaterThanOrEqual(
      small.principalMinor + small.platformFeeMinor,
    );

    // Mid-size target ₦50,000 + ₦500 platform fee -> 1.5% + ₦100 applies
    const mid = calc.quoteInboundCheckoutGrossUp(5_000_000n);
    expect(mid.platformFeeMinor).toBe(50_000n);
    expect(mid.grossDebitMinor - mid.providerFeeMinor).toBeGreaterThanOrEqual(5_050_000n);
    expect(mid.providerFeeMinor).toBeLessThan(200_000n);

    // Large target ₦600,000 + ₦6,000 platform fee -> Paystack fee hits ₦2,000 cap
    const large = calc.quoteInboundCheckoutGrossUp(60_000_000n);
    expect(large.platformFeeMinor).toBe(600_000n);
    expect(large.providerFeeMinor).toBe(200_000n);
    expect(large.grossDebitMinor).toBe(60_800_000n);
  });

  it('computes Paystack Nigeria outbound transfer fee tiers accurately', () => {
    const calc = new FeeCalculator({ ...defaultPolicy, platformPayoutFeeMinor: 2_500n });

    expect(calc.quoteBeneficiaryPayout(500_000n)).toMatchObject({
      principalMinor: 500_000n,
      providerFeeMinor: 1_000n, // <= ₦5,000 -> ₦10
      platformFeeMinor: 2_500n,
      totalFeeMinor: 3_500n,
      grossDebitMinor: 503_500n,
      netCreditMinor: 500_000n,
    });

    expect(calc.quoteBeneficiaryPayout(500_100n).providerFeeMinor).toBe(2_500n); // ₦5,001 -> ₦25
    expect(calc.quoteBeneficiaryPayout(5_000_000n).providerFeeMinor).toBe(2_500n); // ₦50,000 -> ₦25
    expect(calc.quoteBeneficiaryPayout(5_000_100n).providerFeeMinor).toBe(5_000n); // ₦50,001 -> ₦50
  });

  it('adds configurable stamp duty for transfers >= ₦10,000 when enabled', () => {
    const calc = new FeeCalculator({ ...defaultPolicy, stampDutyMinor: 5_000n });
    expect(calc.quoteBeneficiaryPayout(999_900n).providerFeeMinor).toBe(2_500n);
    expect(calc.quoteBeneficiaryPayout(1_000_000n).providerFeeMinor).toBe(7_500n);
  });

  it('quotes internal wallet operations with zero Paystack provider fee', () => {
    const calc = new FeeCalculator(defaultPolicy);
    expect(calc.quoteWalletAllocation(20_000_000n)).toMatchObject({
      providerFeeMinor: 0n,
      platformFeeMinor: 0n,
      grossDebitMinor: 20_000_000n,
      netCreditMinor: 20_000_000n,
    });
    expect(calc.quoteWalletToSalary(5_000_000n)).toMatchObject({
      providerFeeMinor: 0n,
      platformFeeMinor: 0n,
      grossDebitMinor: 5_000_000n,
      netCreditMinor: 5_000_000n,
    });
  });
});
