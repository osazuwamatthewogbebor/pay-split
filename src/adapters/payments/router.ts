import { getCountryConfig } from '../../config/countries.js';
import { DomainError } from '../../domain/errors.js';
import type { PaymentPort } from '../../ports/payment.port.js';

export class RegionPaymentRouter {
  private readonly adapters = new Map<string, PaymentPort>();

  public register(key: string, adapter: PaymentPort): void {
    this.adapters.set(key, adapter);
  }

  public resolveForCountry(countryCode: string): PaymentPort {
    const cfg = getCountryConfig(countryCode);
    const adapter = this.adapters.get(cfg.paymentProviderKey);
    if (!adapter) {
      throw new DomainError(
        'PROVIDER_UNAVAILABLE',
        `Payment rail "${cfg.paymentProviderKey}" is not configured for ${cfg.countryName}`,
        501,
      );
    }
    return adapter;
  }

  public resolveByProvider(providerKey: string): PaymentPort | undefined {
    return this.adapters.get(providerKey);
  }
}
