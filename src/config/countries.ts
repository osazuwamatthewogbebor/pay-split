import { DomainError } from '../domain/errors.js';
import type { KycIdentityMethod } from '../ports/verification.port.js';

export type WalletCategory =
  | 'SAVINGS'
  | 'EMERGENCY'
  | 'RENT'
  | 'BILLS'
  | 'EDUCATION'
  | 'TRAVEL'
  | 'INVESTMENT'
  | 'OTHER';

export type BeneficiaryCategory =
  | 'FAMILY'
  | 'PERSONAL'
  | 'RENT'
  | 'UTILITIES'
  | 'EDUCATION'
  | 'BILLS'
  | 'OTHER';

export const WALLET_CATEGORIES: readonly WalletCategory[] = [
  'SAVINGS',
  'EMERGENCY',
  'RENT',
  'BILLS',
  'EDUCATION',
  'TRAVEL',
  'INVESTMENT',
  'OTHER',
];

export const BENEFICIARY_CATEGORIES: readonly BeneficiaryCategory[] = [
  'FAMILY',
  'PERSONAL',
  'RENT',
  'UTILITIES',
  'EDUCATION',
  'BILLS',
  'OTHER',
];

export const WALLET_ACCENT_COLORS = [
  'green',
  'blue',
  'amber',
  'purple',
  'red',
  'teal',
  'slate',
] as const;

export type WalletAccentColor = (typeof WALLET_ACCENT_COLORS)[number];

export const SUPPORTED_COUNTRY_CODES = ['NG', 'US', 'GB', 'GH'] as const;
export type SupportedCountryCode = (typeof SUPPORTED_COUNTRY_CODES)[number];

export interface CountryConfig {
  countryCode: string;
  countryName: string;
  currency: string;
  currencySymbol: string;
  minorUnitDigits: number;
  dialCode: string;
  phoneRegex: RegExp;
  phoneExample: string;
  kycEnabled: boolean;
  kycProviderKey: 'dojah' | 'international_stub';
  paymentProviderKey: 'paystack' | 'international_stub';
  requiresLiveness: boolean;
  selectableIdentityMethods: readonly KycIdentityMethod[];
  requiredInternationalFields: readonly string[];
}

export const SUPPORTED_COUNTRIES: readonly CountryConfig[] = [
  {
    countryCode: 'NG',
    countryName: 'Nigeria',
    currency: 'NGN',
    currencySymbol: '₦',
    minorUnitDigits: 2,
    dialCode: '+234',
    phoneRegex: /^\+234[789][01]\d{8}$/,
    phoneExample: '+2348034567890',
    kycEnabled: true,
    kycProviderKey: 'dojah',
    paymentProviderKey: 'paystack',
    requiresLiveness: true,
    selectableIdentityMethods: ['BVN', 'NIN'],
    requiredInternationalFields: [],
  },
  {
    countryCode: 'US',
    countryName: 'United States',
    currency: 'USD',
    currencySymbol: '$',
    minorUnitDigits: 2,
    dialCode: '+1',
    phoneRegex: /^\+1\d{10}$/,
    phoneExample: '+14155552671',
    kycEnabled: false,
    kycProviderKey: 'international_stub',
    paymentProviderKey: 'international_stub',
    requiresLiveness: true,
    selectableIdentityMethods: ['PASSPORT', 'DRIVERS_LICENSE'],
    requiredInternationalFields: ['legalFirstName', 'legalLastName', 'dateOfBirth', 'residentialAddress', 'documentNumber'],
  },
  {
    countryCode: 'GB',
    countryName: 'United Kingdom',
    currency: 'GBP',
    currencySymbol: '£',
    minorUnitDigits: 2,
    dialCode: '+44',
    phoneRegex: /^\+44\d{10}$/,
    phoneExample: '+447911123456',
    kycEnabled: false,
    kycProviderKey: 'international_stub',
    paymentProviderKey: 'international_stub',
    requiresLiveness: true,
    selectableIdentityMethods: ['PASSPORT', 'DRIVERS_LICENSE'],
    requiredInternationalFields: ['legalFirstName', 'legalLastName', 'dateOfBirth', 'residentialAddress', 'documentNumber'],
  },
  {
    countryCode: 'GH',
    countryName: 'Ghana',
    currency: 'GHS',
    currencySymbol: 'GH₵',
    minorUnitDigits: 2,
    dialCode: '+233',
    phoneRegex: /^\+233\d{9}$/,
    phoneExample: '+233241234567',
    kycEnabled: false,
    kycProviderKey: 'international_stub',
    paymentProviderKey: 'international_stub',
    requiresLiveness: true,
    selectableIdentityMethods: ['NATIONAL_ID', 'PASSPORT'],
    requiredInternationalFields: ['legalFirstName', 'legalLastName', 'dateOfBirth', 'documentNumber'],
  },
];

export function getCountryConfig(countryCode: string): CountryConfig {
  const upper = countryCode.trim().toUpperCase();
  const found = SUPPORTED_COUNTRIES.find((c) => c.countryCode === upper);
  if (!found) {
    throw new DomainError('VALIDATION_ERROR', `Unsupported country code: "${countryCode}"`, 400);
  }
  return found;
}

export function validateCountryPhone(countryCode: string, phoneNumber: string): string {
  const cfg = getCountryConfig(countryCode);
  const normalized = phoneNumber.replace(/[\s-]/g, '');
  if (!cfg.phoneRegex.test(normalized)) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `Invalid phone number for ${cfg.countryName}. Expected format like ${cfg.phoneExample}`,
      400,
    );
  }
  return normalized;
}
