import { DomainError } from './errors.js';
import type { FeeCalculator } from './fees.js';
import { computePercentageFloor } from './money.js';

export type DestinationType = 'WALLET' | 'BENEFICIARY';
export type AllocationMethod = 'FIXED' | 'PERCENTAGE';

export interface SplitRuleInput {
  id: string;
  ruleName: string;
  destinationType: DestinationType;
  destinationId: string;
  destinationName: string;
  currency: string;
  allocationMethod: AllocationMethod;
  allocationValue: bigint; // Minor units if FIXED; bps (1..10000) if PERCENTAGE
  priority: number; // 1 (highest) .. 10 (lowest)
  createdAt: Date;
}

export interface EvaluatedSplitItem {
  ruleId: string;
  ruleName: string;
  destinationType: DestinationType;
  destinationId: string;
  destinationName: string;
  allocationMethod: AllocationMethod;
  allocationValue: bigint;
  priority: number;
  requestedPrincipalMinor: bigint;
  providerFeeMinor: bigint;
  platformFeeMinor: bigint;
  totalDebitMinor: bigint;
  availableBeforeMinor: bigint;
  availableAfterMinor: bigint;
  outcome: 'EXECUTE' | 'SKIPPED_INSUFFICIENT_FUNDS';
  skipReason?: string;
}

export interface EvaluatedSplitPlan {
  currency: string;
  salaryBasisMinor: bigint;
  availableBeforeMinor: bigint;
  projectedRemainingMinor: bigint;
  totalWalletAllocatedMinor: bigint;
  totalBeneficiaryPrincipalMinor: bigint;
  totalProviderFeeMinor: bigint;
  totalPlatformFeeMinor: bigint;
  items: EvaluatedSplitItem[];
}

export function validateActivePercentageTotal(activePercentagesBps: readonly bigint[]): void {
  const total = activePercentagesBps.reduce((sum, bps) => sum + bps, 0n);
  if (total > 10_000n) {
    throw new DomainError(
      'PERCENTAGE_CAP_EXCEEDED',
      `Active percentage rules total ${total.toString()} bps, exceeding 10000 bps (100%)`,
      422,
    );
  }
}

export function sortSplitRulesDeterministically<T extends Pick<SplitRuleInput, 'priority' | 'createdAt' | 'id'>>(
  rules: readonly T[],
): T[] {
  return [...rules].sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    const timeDiff = a.createdAt.getTime() - b.createdAt.getTime();
    if (timeDiff !== 0) return timeDiff;
    return a.id.localeCompare(b.id);
  });
}

export function evaluateSplitPlan(params: {
  currency: string;
  salaryBasisMinor: bigint;
  availableFundsMinor: bigint;
  rules: readonly SplitRuleInput[];
  alreadyExecutedRuleIds?: ReadonlySet<string>;
  feeCalculator: FeeCalculator;
}): EvaluatedSplitPlan {
  const {
    currency,
    salaryBasisMinor,
    availableFundsMinor,
    rules,
    alreadyExecutedRuleIds = new Set<string>(),
    feeCalculator,
  } = params;

  if (salaryBasisMinor <= 0n || availableFundsMinor < 0n) {
    throw new DomainError('VALIDATION_ERROR', 'Invalid split basis or available funds', 400);
  }

  for (const rule of rules) {
    if (rule.currency !== currency) {
      throw new DomainError(
        'CROSS_CURRENCY_UNSUPPORTED',
        `Rule "${rule.ruleName}" currency ${rule.currency} does not match deposit currency ${currency}`,
        422,
      );
    }
    if (rule.priority < 1 || rule.priority > 10) {
      throw new DomainError('VALIDATION_ERROR', 'Rule priority must be between 1 and 10', 400);
    }
  }

  const ordered = sortSplitRulesDeterministically(
    rules.filter((r) => !alreadyExecutedRuleIds.has(r.id)),
  );

  let remaining = availableFundsMinor;
  let totalWalletAllocatedMinor = 0n;
  let totalBeneficiaryPrincipalMinor = 0n;
  let totalProviderFeeMinor = 0n;
  let totalPlatformFeeMinor = 0n;
  const items: EvaluatedSplitItem[] = [];

  for (const rule of ordered) {
    const requestedPrincipalMinor =
      rule.allocationMethod === 'FIXED'
        ? rule.allocationValue
        : computePercentageFloor(salaryBasisMinor, rule.allocationValue);

    if (requestedPrincipalMinor <= 0n) {
      items.push({
        ruleId: rule.id,
        ruleName: rule.ruleName,
        destinationType: rule.destinationType,
        destinationId: rule.destinationId,
        destinationName: rule.destinationName,
        allocationMethod: rule.allocationMethod,
        allocationValue: rule.allocationValue,
        priority: rule.priority,
        requestedPrincipalMinor: 0n,
        providerFeeMinor: 0n,
        platformFeeMinor: 0n,
        totalDebitMinor: 0n,
        availableBeforeMinor: remaining,
        availableAfterMinor: remaining,
        outcome: 'SKIPPED_INSUFFICIENT_FUNDS',
        skipReason: 'Calculated allocation rounded to 0 minor units',
      });
      continue;
    }

    const quote =
      rule.destinationType === 'WALLET'
        ? feeCalculator.quoteWalletAllocation(requestedPrincipalMinor)
        : feeCalculator.quoteBeneficiaryPayout(requestedPrincipalMinor);

    if (remaining < quote.grossDebitMinor) {
      items.push({
        ruleId: rule.id,
        ruleName: rule.ruleName,
        destinationType: rule.destinationType,
        destinationId: rule.destinationId,
        destinationName: rule.destinationName,
        allocationMethod: rule.allocationMethod,
        allocationValue: rule.allocationValue,
        priority: rule.priority,
        requestedPrincipalMinor,
        providerFeeMinor: quote.providerFeeMinor,
        platformFeeMinor: quote.platformFeeMinor,
        totalDebitMinor: quote.grossDebitMinor,
        availableBeforeMinor: remaining,
        availableAfterMinor: remaining,
        outcome: 'SKIPPED_INSUFFICIENT_FUNDS',
        skipReason: `Insufficient funds: needed ${quote.grossDebitMinor.toString()} minor units, available ${remaining.toString()}`,
      });
      continue;
    }

    const before = remaining;
    remaining -= quote.grossDebitMinor;

    if (rule.destinationType === 'WALLET') {
      totalWalletAllocatedMinor += requestedPrincipalMinor;
    } else {
      totalBeneficiaryPrincipalMinor += requestedPrincipalMinor;
    }
    totalProviderFeeMinor += quote.providerFeeMinor;
    totalPlatformFeeMinor += quote.platformFeeMinor;

    items.push({
      ruleId: rule.id,
      ruleName: rule.ruleName,
      destinationType: rule.destinationType,
      destinationId: rule.destinationId,
      destinationName: rule.destinationName,
      allocationMethod: rule.allocationMethod,
      allocationValue: rule.allocationValue,
      priority: rule.priority,
      requestedPrincipalMinor,
      providerFeeMinor: quote.providerFeeMinor,
      platformFeeMinor: quote.platformFeeMinor,
      totalDebitMinor: quote.grossDebitMinor,
      availableBeforeMinor: before,
      availableAfterMinor: remaining,
      outcome: 'EXECUTE',
    });
  }

  return {
    currency,
    salaryBasisMinor,
    availableBeforeMinor: availableFundsMinor,
    projectedRemainingMinor: remaining,
    totalWalletAllocatedMinor,
    totalBeneficiaryPrincipalMinor,
    totalProviderFeeMinor,
    totalPlatformFeeMinor,
    items,
  };
}
