import { describe, expect, it } from 'vitest';
import {
  bpsToPercentString,
  computePercentageFloor,
  formatMinorCurrency,
  parseMajorToMinor,
  percentToBps,
} from '../../../src/domain/money.js';

describe('money domain helpers', () => {
  it('parses major unit strings and numbers into bigint minor units without floating-point drift', () => {
    expect(parseMajorToMinor('600000', 2)).toBe(60_000_000n);
    expect(parseMajorToMinor('1234.56', 2)).toBe(123_456n);
    expect(parseMajorToMinor('0.01', 2)).toBe(1n);
    expect(parseMajorToMinor('19.99', 2)).toBe(1_999n);
  });

  it('rejects invalid or over-precision major amounts', () => {
    expect(() => parseMajorToMinor('-10', 2)).toThrow();
    expect(() => parseMajorToMinor('10.123', 2)).toThrow();
    expect(() => parseMajorToMinor('abc', 2)).toThrow();
  });

  it('formats minor units into display strings accurately', () => {
    expect(formatMinorCurrency(60_000_000n, 'NGN', 2)).toBe('₦600,000.00');
    expect(formatMinorCurrency(123_456n, 'USD', 2)).toBe('$1,234.56');
  });

  it('converts percentages to basis points (bps) and back without floats', () => {
    expect(percentToBps('10')).toBe(1_000n);
    expect(percentToBps('12.5')).toBe(1_250n);
    expect(percentToBps('33.33')).toBe(3_333n);
    expect(percentToBps('100')).toBe(10_000n);
    expect(bpsToPercentString(1_250n)).toBe('12.50%');

    expect(() => percentToBps('0')).toThrow();
    expect(() => percentToBps('100.01')).toThrow();
    expect(() => percentToBps('10.123')).toThrow();
  });

  it('computes percentage allocations using floor integer division', () => {
    expect(computePercentageFloor(60_000_000n, 1_000n)).toBe(6_000_000n);
    expect(computePercentageFloor(100_000n, 3_333n)).toBe(33_330n);
    expect(computePercentageFloor(100n, 3_333n)).toBe(33n);
  });
});
