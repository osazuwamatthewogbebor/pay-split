import { describe, expect, it } from 'vitest';
import { FeeCalculator } from '../../../src/domain/fees.js';
import {
  evaluateSplitPlan,
  validateActivePercentageTotal,
  type SplitRuleInput,
} from '../../../src/domain/split-engine.js';

const feeCalc = new FeeCalculator({
  currency: 'NGN',
  passDvaFeeToUser: false,
  platformPayInBps: 0n,
  platformPayoutFeeMinor: 0n,
  platformWalletMoveFeeMinor: 0n,
  stampDutyMinor: 0n,
});

const baseDate = new Date('2026-12-01T10:00:00Z');

describe('split-engine', () => {
  it('executes the PRD ₦600,000 example accurately in priority order and leaves remainder in salary account', () => {
    const rules: SplitRuleInput[] = [
      {
        id: 'r-savings',
        ruleName: 'Savings',
        destinationType: 'WALLET',
        destinationId: 'w-1',
        destinationName: 'Savings Vault',
        currency: 'NGN',
        allocationMethod: 'FIXED',
        allocationValue: 20_000_000n, // ₦200,000
        priority: 4,
        createdAt: baseDate,
      },
      {
        id: 'r-tithe',
        ruleName: 'Tithe',
        destinationType: 'BENEFICIARY',
        destinationId: 'b-1',
        destinationName: 'Church',
        currency: 'NGN',
        allocationMethod: 'PERCENTAGE',
        allocationValue: 1_000n, // 10%
        priority: 1,
        createdAt: baseDate,
      },
      {
        id: 'r-mother',
        ruleName: 'Mother',
        destinationType: 'BENEFICIARY',
        destinationId: 'b-2',
        destinationName: 'Mother',
        currency: 'NGN',
        allocationMethod: 'FIXED',
        allocationValue: 10_000_000n, // ₦100,000
        priority: 2,
        createdAt: baseDate,
      },
      {
        id: 'r-brother',
        ruleName: 'Brother',
        destinationType: 'BENEFICIARY',
        destinationId: 'b-3',
        destinationName: 'Brother',
        currency: 'NGN',
        allocationMethod: 'FIXED',
        allocationValue: 5_000_000n, // ₦50,000 (fee ₦25)
        priority: 3,
        createdAt: baseDate,
      },
    ];

    const plan = evaluateSplitPlan({
      currency: 'NGN',
      salaryBasisMinor: 60_000_000n,
      availableFundsMinor: 60_000_000n,
      rules,
      feeCalculator: feeCalc,
    });

    expect(plan.items.map((i) => i.ruleId)).toEqual(['r-tithe', 'r-mother', 'r-brother', 'r-savings']);
    expect(plan.items[0]).toMatchObject({
      outcome: 'EXECUTE',
      requestedPrincipalMinor: 6_000_000n,
      providerFeeMinor: 5_000n,
    });
    expect(plan.items[1]).toMatchObject({
      outcome: 'EXECUTE',
      requestedPrincipalMinor: 10_000_000n,
      providerFeeMinor: 5_000n,
    });
    expect(plan.items[2]).toMatchObject({
      outcome: 'EXECUTE',
      requestedPrincipalMinor: 5_000_000n,
      providerFeeMinor: 2_500n,
    });
    expect(plan.items[3]).toMatchObject({
      outcome: 'EXECUTE',
      requestedPrincipalMinor: 20_000_000n,
      providerFeeMinor: 0n,
    });
    expect(plan.totalWalletAllocatedMinor).toBe(20_000_000n);
    expect(plan.totalBeneficiaryPrincipalMinor).toBe(21_000_000n);
    expect(plan.totalProviderFeeMinor).toBe(12_500n);
    expect(plan.projectedRemainingMinor).toBe(18_987_500n);
  });

  it('uses original salary as percentage base even after higher-priority rules run, and breaks equal priority by createdAt then id', () => {
    const rules: SplitRuleInput[] = [
      {
        id: 'r-2',
        ruleName: 'Ten Percent',
        destinationType: 'WALLET',
        destinationId: 'w-2',
        destinationName: 'W2',
        currency: 'NGN',
        allocationMethod: 'PERCENTAGE',
        allocationValue: 1_000n, // 10% of 100,000 = 10,000 (NOT 10% of 60,000)
        priority: 2,
        createdAt: new Date('2026-12-01T10:05:00Z'),
      },
      {
        id: 'r-1b',
        ruleName: 'Second Equal Priority',
        destinationType: 'WALLET',
        destinationId: 'w-1b',
        destinationName: 'W1B',
        currency: 'NGN',
        allocationMethod: 'FIXED',
        allocationValue: 1_000_000n,
        priority: 1,
        createdAt: new Date('2026-12-01T10:02:00Z'),
      },
      {
        id: 'r-1a',
        ruleName: 'First Equal Priority',
        destinationType: 'WALLET',
        destinationId: 'w-1a',
        destinationName: 'W1A',
        currency: 'NGN',
        allocationMethod: 'FIXED',
        allocationValue: 3_000_000n,
        priority: 1,
        createdAt: new Date('2026-12-01T10:01:00Z'),
      },
    ];

    const plan = evaluateSplitPlan({
      currency: 'NGN',
      salaryBasisMinor: 10_000_000n,
      availableFundsMinor: 10_000_000n,
      rules,
      feeCalculator: feeCalc,
    });

    expect(plan.items.map((i) => i.ruleId)).toEqual(['r-1a', 'r-1b', 'r-2']);
    expect(plan.items[2]?.requestedPrincipalMinor).toBe(1_000_000n);
  });

  it('skips rules cleanly without partial funding when remaining funds cannot cover principal + fees, and continues to lower-priority rules', () => {
    const rules: SplitRuleInput[] = [
      {
        id: 'r-1',
        ruleName: 'Rent',
        destinationType: 'WALLET',
        destinationId: 'w-1',
        destinationName: 'Rent',
        currency: 'NGN',
        allocationMethod: 'FIXED',
        allocationValue: 15_000_000n, // ₦150k
        priority: 1,
        createdAt: baseDate,
      },
      {
        id: 'r-2-exact-fee-fail',
        ruleName: 'Mom',
        destinationType: 'BENEFICIARY',
        destinationId: 'b-1',
        destinationName: 'Mom',
        currency: 'NGN',
        allocationMethod: 'FIXED',
        allocationValue: 10_000_000n, // Needs ₦100k + ₦50 fee, only ₦100k left -> skip!
        priority: 2,
        createdAt: baseDate,
      },
      {
        id: 'r-3-small',
        ruleName: 'Data',
        destinationType: 'WALLET',
        destinationId: 'w-2',
        destinationName: 'Bills',
        currency: 'NGN',
        allocationMethod: 'FIXED',
        allocationValue: 2_000_000n, // ₦20k <= ₦100k -> executes!
        priority: 3,
        createdAt: baseDate,
      },
    ];

    const plan = evaluateSplitPlan({
      currency: 'NGN',
      salaryBasisMinor: 25_000_000n,
      availableFundsMinor: 25_000_000n,
      rules,
      feeCalculator: feeCalc,
    });

    expect(plan.items[0]?.outcome).toBe('EXECUTE');
    expect(plan.items[1]).toMatchObject({
      outcome: 'SKIPPED_INSUFFICIENT_FUNDS',
      requestedPrincipalMinor: 10_000_000n,
      availableBeforeMinor: 10_000_000n,
    });
    expect(plan.items[2]?.outcome).toBe('EXECUTE');
    expect(plan.projectedRemainingMinor).toBe(8_000_000n);
  });

  it('ignores rules already executed for the deposit and rejects cross-currency rules', () => {
    const rules: SplitRuleInput[] = [
      {
        id: 'r-done',
        ruleName: 'Already Done',
        destinationType: 'WALLET',
        destinationId: 'w-1',
        destinationName: 'W1',
        currency: 'NGN',
        allocationMethod: 'FIXED',
        allocationValue: 500_000n,
        priority: 1,
        createdAt: baseDate,
      },
      {
        id: 'r-new',
        ruleName: 'New Rule',
        destinationType: 'WALLET',
        destinationId: 'w-2',
        destinationName: 'W2',
        currency: 'NGN',
        allocationMethod: 'FIXED',
        allocationValue: 500_000n,
        priority: 2,
        createdAt: baseDate,
      },
    ];

    const plan = evaluateSplitPlan({
      currency: 'NGN',
      salaryBasisMinor: 2_000_000n,
      availableFundsMinor: 1_500_000n,
      rules,
      alreadyExecutedRuleIds: new Set(['r-done']),
      feeCalculator: feeCalc,
    });

    expect(plan.items).toHaveLength(1);
    expect(plan.items[0]?.ruleId).toBe('r-new');

    const firstRule = rules[0];
    if (!firstRule) throw new Error('Missing test rule');
    expect(() =>
      evaluateSplitPlan({
        currency: 'NGN',
        salaryBasisMinor: 2_000_000n,
        availableFundsMinor: 2_000_000n,
        rules: [{ ...firstRule, currency: 'USD' }],
        feeCalculator: feeCalc,
      }),
    ).toThrow();
  });

  it('rejects active percentage totals exceeding 100% (10000 bps)', () => {
    expect(() => {
      validateActivePercentageTotal([5_000n, 5_000n]);
    }).not.toThrow();
    expect(() => {
      validateActivePercentageTotal([6_000n, 4_001n]);
    }).toThrow();
  });
});
