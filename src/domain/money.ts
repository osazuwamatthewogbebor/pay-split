import { DomainError } from './errors.js';

const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = {
  NGN: '₦',
  USD: '$',
  GBP: '£',
  GHS: 'GH₵',
  KES: 'KSh',
};

export function parseMajorToMinor(input: string, minorDigits = 2): bigint {
  const trimmed = input.trim().replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new DomainError('VALIDATION_ERROR', `Invalid monetary amount: "${input}"`, 400);
  }

  const [wholePart = '0', fracPart = ''] = trimmed.split('.');
  if (fracPart.length > minorDigits) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `Amount "${input}" exceeds ${String(minorDigits)} decimal places`,
      400,
    );
  }

  const paddedFrac = fracPart.padEnd(minorDigits, '0');
  return BigInt(`${wholePart}${paddedFrac}`);
}

export function formatMinorCurrency(
  minor: bigint,
  currency: string,
  minorDigits = 2,
): string {
  const symbol = CURRENCY_SYMBOLS[currency] ?? `${currency} `;
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const factor = 10n ** BigInt(minorDigits);
  const whole = abs / factor;
  const frac = abs % factor;
  const wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fracStr = minorDigits > 0 ? `.${frac.toString().padStart(minorDigits, '0')}` : '';
  return `${negative ? '-' : ''}${symbol}${wholeFormatted}${fracStr}`;
}

export function percentToBps(percentInput: string): bigint {
  const trimmed = percentInput.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new DomainError('VALIDATION_ERROR', `Invalid percentage: "${percentInput}"`, 400);
  }
  const [wholePart = '0', fracPart = ''] = trimmed.split('.');
  if (fracPart.length > 2) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `Percentage "${percentInput}" supports at most 2 decimal places`,
      400,
    );
  }
  const bps = BigInt(`${wholePart}${fracPart.padEnd(2, '0')}`);
  if (bps <= 0n || bps > 10_000n) {
    throw new DomainError(
      'VALIDATION_ERROR',
      'Percentage must be greater than 0% and at most 100%',
      400,
    );
  }
  return bps;
}

export function bpsToPercentString(bps: bigint): string {
  const whole = bps / 100n;
  const frac = (bps % 100n).toString().padStart(2, '0');
  return `${whole.toString()}.${frac}%`;
}

export function computePercentageFloor(baseMinor: bigint, bps: bigint): bigint {
  if (baseMinor < 0n || bps < 0n || bps > 10_000n) {
    throw new DomainError('VALIDATION_ERROR', 'Invalid percentage calculation inputs', 400);
  }
  return (baseMinor * bps) / 10_000n;
}
