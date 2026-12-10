import { Router } from 'express';
import type { RegionPaymentRouter } from '../../adapters/payments/router.js';
import {
  BENEFICIARY_CATEGORIES,
  SUPPORTED_COUNTRIES,
  WALLET_ACCENT_COLORS,
  WALLET_CATEGORIES,
} from '../../config/countries.js';
import type { FeeCalculator } from '../../domain/fees.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { validateBody } from '../middleware/validate.middleware.js';
import { feeQuoteSchema } from '../schemas/api.schemas.js';
import { okResponse } from '../types.js';

export function createMetaRouter(params: {
  paymentRouter: RegionPaymentRouter;
  feeCalculator: FeeCalculator;
}): Router {
  const router = Router();

  router.get('/meta/countries', (_req, res) => {
    res.json(
      okResponse(
        SUPPORTED_COUNTRIES.map((c) => ({
          countryCode: c.countryCode,
          countryName: c.countryName,
          currency: c.currency,
          currencySymbol: c.currencySymbol,
          minorUnitDigits: c.minorUnitDigits,
          dialCode: c.dialCode,
          phoneExample: c.phoneExample,
          kycEnabled: c.kycEnabled,
          requiresLiveness: c.requiresLiveness,
          selectableIdentityMethods: c.selectableIdentityMethods,
          requiredInternationalFields: c.requiredInternationalFields,
        })),
      ),
    );
  });

  router.get(
    '/meta/banks',
    asyncHandler(async (req, res) => {
      const country = typeof req.query['country'] === 'string' ? req.query['country'] : 'NG';
      const adapter = params.paymentRouter.resolveForCountry(country);
      const banks = await adapter.listBanks(country);
      res.json(okResponse(banks));
    }),
  );

  router.get('/meta/categories', (_req, res) => {
    res.json(
      okResponse({
        walletCategories: WALLET_CATEGORIES,
        walletAccentColors: WALLET_ACCENT_COLORS,
        beneficiaryCategories: BENEFICIARY_CATEGORIES,
      }),
    );
  });

  router.get('/meta/fees', (_req, res) => {
    const policy = params.feeCalculator.getPolicy();
    res.json(
      okResponse({
        currency: policy.currency,
        passDvaFeeToUser: policy.passDvaFeeToUser,
        platformPayInBps: policy.platformPayInBps.toString(),
        platformPayoutFeeMinor: policy.platformPayoutFeeMinor.toString(),
        platformWalletMoveFeeMinor: policy.platformWalletMoveFeeMinor.toString(),
        stampDutyMinor: policy.stampDutyMinor.toString(),
        providerSchedules: {
          paystackDva: '1% capped at 30,000 minor units (₦300)',
          paystackCheckout: '1.5% + 10,000 minor units (₦100 waived < ₦2,500), capped at 200,000 minor units (₦2,000)',
          paystackTransfers: '≤ ₦5,000: ₦10 | ₦5,001–₦50,000: ₦25 | > ₦50,000: ₦50',
        },
      }),
    );
  });

  router.post(
    '/fees/quote',
    validateBody(feeQuoteSchema),
    (req, res) => {
      const body = req.body as { flow: string; amountMinor: bigint };
      let quote;
      switch (body.flow) {
        case 'PAY_IN_DVA':
          quote = params.feeCalculator.quoteInboundDva(body.amountMinor);
          break;
        case 'PAY_IN_CHECKOUT':
          quote = params.feeCalculator.quoteInboundCheckoutGrossUp(body.amountMinor);
          break;
        case 'BENEFICIARY_PAYOUT':
          quote = params.feeCalculator.quoteBeneficiaryPayout(body.amountMinor);
          break;
        case 'WALLET_ALLOCATION':
          quote = params.feeCalculator.quoteWalletAllocation(body.amountMinor);
          break;
        default:
          quote = params.feeCalculator.quoteWalletToSalary(body.amountMinor);
      }

      res.json(
        okResponse({
          flow: quote.flow,
          currency: quote.currency,
          feeBearer: quote.feeBearer,
          principalMinor: quote.principalMinor.toString(),
          providerFeeMinor: quote.providerFeeMinor.toString(),
          platformFeeMinor: quote.platformFeeMinor.toString(),
          totalFeeMinor: quote.totalFeeMinor.toString(),
          grossDebitMinor: quote.grossDebitMinor.toString(),
          netCreditMinor: quote.netCreditMinor.toString(),
        }),
      );
    },
  );

  return router;
}
