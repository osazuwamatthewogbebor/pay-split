import { getCountryConfig } from '../../config/countries.js';
import { DomainError } from '../../domain/errors.js';
import type { VerificationPort } from '../../ports/verification.port.js';

export class RegionVerificationRouter {
  private readonly adapters = new Map<string, VerificationPort>();

  public register(key: string, adapter: VerificationPort): void {
    this.adapters.set(key, adapter);
  }

  public resolve(countryCode: string): VerificationPort {
    const cfg = getCountryConfig(countryCode);
    if (!cfg.kycEnabled) {
      throw new DomainError(
        'KYC_REGION_UNSUPPORTED',
        `KYC verification for ${cfg.countryName} (${cfg.countryCode}) is not enabled in this v1 region deployment`,
        501,
      );
    }
    const adapter = this.adapters.get(cfg.kycProviderKey);
    if (!adapter) {
      throw new DomainError(
        'KYC_REGION_UNSUPPORTED',
        `No verification adapter registered for ${cfg.kycProviderKey}`,
        501,
      );
    }
    return adapter;
  }

  public resolveByProvider(providerKey: string): VerificationPort | undefined {
    return this.adapters.get(providerKey);
  }
}
