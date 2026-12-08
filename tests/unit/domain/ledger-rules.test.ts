import { describe, expect, it } from 'vitest';
import {
  assertBalancedJournalEntries,
  computeAccountBalance,
  assertNonNegativeAfterDebit,
  type JournalLineInput,
} from '../../../src/domain/ledger-rules.js';

describe('ledger-rules', () => {
  it('accepts balanced double-entry journals and rejects any 1-kobo imbalance', () => {
    const validLines: JournalLineInput[] = [
      { ledgerAccountId: 'acc-salary', currency: 'NGN', direction: 'DEBIT', amountMinor: 10_005_000n },
      { ledgerAccountId: 'acc-clearing', currency: 'NGN', direction: 'CREDIT', amountMinor: 10_000_000n },
      { ledgerAccountId: 'acc-fee', currency: 'NGN', direction: 'CREDIT', amountMinor: 5_000n },
    ];
    expect(() => {
      assertBalancedJournalEntries('NGN', validLines);
    }).not.toThrow();

    const unbalanced: JournalLineInput[] = [
      { ledgerAccountId: 'acc-salary', currency: 'NGN', direction: 'DEBIT', amountMinor: 10_005_000n },
      { ledgerAccountId: 'acc-clearing', currency: 'NGN', direction: 'CREDIT', amountMinor: 10_004_999n },
    ];
    expect(() => {
      assertBalancedJournalEntries('NGN', unbalanced);
    }).toThrow();
  });

  it('rejects empty journals, non-positive amounts, and mixed currencies', () => {
    expect(() => {
      assertBalancedJournalEntries('NGN', []);
    }).toThrow();
    expect(() => {
      assertBalancedJournalEntries('NGN', [
        { ledgerAccountId: 'a', currency: 'NGN', direction: 'DEBIT', amountMinor: 0n },
        { ledgerAccountId: 'b', currency: 'NGN', direction: 'CREDIT', amountMinor: 0n },
      ]);
    }).toThrow();
    expect(() => {
      assertBalancedJournalEntries('NGN', [
        { ledgerAccountId: 'a', currency: 'NGN', direction: 'DEBIT', amountMinor: 100n },
        { ledgerAccountId: 'b', currency: 'USD', direction: 'CREDIT', amountMinor: 100n },
      ]);
    }).toThrow();
  });

  it('computes balances by normalBalance and guards user accounts from going negative', () => {
    expect(computeAccountBalance('CREDIT', { creditsMinor: 60_000_000n, debitsMinor: 20_000_000n })).toBe(
      40_000_000n,
    );
    expect(computeAccountBalance('DEBIT', { creditsMinor: 5_000_000n, debitsMinor: 12_000_000n })).toBe(
      7_000_000n,
    );

    expect(() => {
      assertNonNegativeAfterDebit(40_000_000n, 40_000_000n);
    }).not.toThrow();
    expect(() => {
      assertNonNegativeAfterDebit(40_000_000n, 40_000_001n);
    }).toThrow();
  });
});
