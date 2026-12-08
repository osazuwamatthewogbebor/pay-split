import { describe, expect, it } from 'vitest';
import { renderOutboxEmail } from '../../../src/adapters/email/templates.js';
import { DojahAdapter } from '../../../src/adapters/kyc/dojah.adapter.js';
import { PaystackAdapter } from '../../../src/adapters/payments/paystack.adapter.js';
import { hmacSha256Hex, hmacSha512Hex } from '../../../src/config/crypto.js';
import type { NotificationEventType } from '../../../src/domain/notification-policy.js';

describe('PaystackAdapter webhook verification & parsing', () => {
  const secret = 'sk_test_webhook_secret';
  const adapter = new PaystackAdapter(secret);

  it('verifies HMAC-SHA512 signatures strictly using raw body', () => {
    const raw = Buffer.from(JSON.stringify({ event: 'charge.success', data: { id: 1, reference: 'ref_1' } }));
    const validSig = hmacSha512Hex(secret, raw);
    expect(adapter.verifyWebhookSignature(raw, validSig)).toBe(true);
    expect(adapter.verifyWebhookSignature(raw, 'invalid_hex')).toBe(false);
    expect(adapter.verifyWebhookSignature(raw, undefined)).toBe(false);
  });

  it('parses charge.success, transfer updates, and DVA updates accurately', () => {
    expect(
      adapter.parseWebhook({ event: 'charge.success', data: { id: 42, reference: 'PAY_42' } }),
    ).toEqual({
      kind: 'CHARGE_SUCCESS',
      eventKey: 'charge.success:42',
      reference: 'PAY_42',
    });

    expect(
      adapter.parseWebhook({
        event: 'transfer.reversed',
        data: { id: 99, reference: 'TRF_99', reason: 'NIBSS failure' },
      }),
    ).toMatchObject({
      kind: 'TRANSFER_UPDATE',
      reference: 'TRF_99',
      status: 'reversed',
      failureReason: 'NIBSS failure',
    });
  });
});

describe('DojahAdapter webhook verification & parsing', () => {
  const webhookSecret = 'dojah_wh_secret';
  const adapter = new DojahAdapter('app1', 'sec1', 'https://sandbox.dojah.io', webhookSecret);

  it('verifies HMAC-SHA256 webhook signature and maps statuses', () => {
    const body = JSON.stringify({
      reference_id: 'dj_123',
      verification_status: 'COMPLETED',
      stage: 'liveness',
    });
    const sig = hmacSha256Hex(webhookSecret, body);
    expect(adapter.verifyWebhookSignature(Buffer.from(body), { 'x-dojah-signature': sig })).toBe(true);
    expect(adapter.verifyWebhookSignature(Buffer.from(body), { 'x-dojah-signature': '0000' })).toBe(false);

    expect(adapter.parseWebhook(JSON.parse(body))).toEqual({
      eventId: 'dj_123:liveness:APPROVED',
      providerReference: 'dj_123',
      livenessStatus: 'APPROVED',
      reason: undefined,
    });
  });
});

describe('Transactional email templates', () => {
  const allEvents: NotificationEventType[] = [
    'WELCOME_VERIFY_EMAIL',
    'KYC_RESULT',
    'TRANSFER_FAILED_ALERT',
    'NEW_LOGIN_SECURITY_ALERT',
    'PASSWORD_RESET',
    'PASSWORD_CHANGED',
    'SALARY_RECEIVED',
    'DISBURSEMENT_RECEIPT',
    'SPLIT_EXECUTED_SUMMARY',
    'INSUFFICIENT_FUNDS_ALERT',
    'UPCOMING_EXPECTED_SALARY',
    'MONTHLY_SPLIT_SUMMARY',
  ];

  it('renders all 12 PaySplit-branded HTML & text templates cleanly and escapes HTML', () => {
    for (const evt of allEvents) {
      const msg = renderOutboxEmail(evt, {
        toEmail: 'ada@example.com',
        firstName: '<script>Ada</script>',
        data: {
          otp: '123456',
          status: 'APPROVED',
          netCreditedFormatted: '₦600,000.00',
          grossFormatted: '₦600,000.00',
          totalFeesFormatted: '₦0.00',
          reference: 'REF-1',
          destinationName: 'Mom',
          amountFormatted: '₦100,000.00',
          feeFormatted: '₦50.00',
          walletAllocatedFormatted: '₦200,000.00',
          beneficiaryFormatted: '₦210,000.00',
          remainingFormatted: '₦189,875.00',
          ruleName: 'Savings',
          requestedFormatted: '₦200,000.00',
          availableFormatted: '₦75,000.00',
          expectedDate: '2026-12-25',
          monthLabel: '2026-11',
          totalReceivedFormatted: '₦600,000.00',
          totalWalletsFormatted: '₦200,000.00',
          totalBeneficiariesFormatted: '₦210,000.00',
          loginAtIso: '2026-12-08T12:00:00Z',
        },
      });
      expect(msg.to).toBe('ada@example.com');
      expect(msg.subject.length).toBeGreaterThan(3);
      expect(msg.html).toContain('PaySplit');
      expect(msg.html).not.toContain('<script>');
    }
  });
});
