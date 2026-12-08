import { DomainError } from './errors.js';

export type LedgerDirection = 'DEBIT' | 'CREDIT';

export interface JournalLineInput {
  ledgerAccountId: string;
  currency: string;
  direction: LedgerDirection;
  amountMinor: bigint;
}

export function assertBalancedJournalEntries(
  journalCurrency: string,
  lines: readonly JournalLineInput[],
): void {
  if (lines.length < 2) {
    throw new DomainError(
      'LEDGER_IMBALANCE',
      'A double-entry journal must contain at least 2 entries',
      500,
    );
  }

  let totalDebits = 0n;
  let totalCredits = 0n;

  for (const line of lines) {
    if (line.currency !== journalCurrency) {
      throw new DomainError(
        'LEDGER_IMBALANCE',
        `Ledger entry currency ${line.currency} does not match journal currency ${journalCurrency}`,
        500,
      );
    }
    if (line.amountMinor <= 0n) {
      throw new DomainError(
        'LEDGER_IMBALANCE',
        'Ledger entry amount must be strictly positive',
        500,
      );
    }
    if (line.direction === 'DEBIT') {
      totalDebits += line.amountMinor;
    } else {
      totalCredits += line.amountMinor;
    }
  }

  if (totalDebits !== totalCredits) {
    throw new DomainError(
      'LEDGER_IMBALANCE',
      `Unbalanced journal: debits=${totalDebits.toString()} credits=${totalCredits.toString()}`,
      500,
    );
  }
}

export function computeAccountBalance(
  normalBalance: LedgerDirection,
  totals: { debitsMinor: bigint; creditsMinor: bigint },
): bigint {
  return normalBalance === 'CREDIT'
    ? totals.creditsMinor - totals.debitsMinor
    : totals.debitsMinor - totals.creditsMinor;
}

export function assertNonNegativeAfterDebit(
  currentBalanceMinor: bigint,
  debitMinor: bigint,
): void {
  if (debitMinor <= 0n) {
    throw new DomainError('VALIDATION_ERROR', 'Debit amount must be positive', 400);
  }
  if (currentBalanceMinor < debitMinor) {
    throw new DomainError(
      'INSUFFICIENT_FUNDS',
      `Insufficient funds: available ${currentBalanceMinor.toString()}, required ${debitMinor.toString()}`,
      422,
    );
  }
}
