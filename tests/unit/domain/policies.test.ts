import { describe, expect, it } from 'vitest';
import {
  computeOverallKycStatus,
  getTierLimits,
  isFinanciallyEligible,
} from '../../../src/domain/kyc-policy.js';
import { computeExpectedSalaryDates, getSalaryCycleStatus } from '../../../src/domain/schedule.js';
import { resolveUserAuthz } from '../../../src/domain/rbac.js';
import {
  resolveNotificationDelivery,
  type NotificationPreferenceState,
} from '../../../src/domain/notification-policy.js';

describe('kyc-policy', () => {
  it('requires both identity and liveness APPROVED before overall status is APPROVED', () => {
    expect(computeOverallKycStatus('APPROVED', 'NOT_STARTED')).toBe('IN_PROGRESS');
    expect(computeOverallKycStatus('APPROVED', 'PENDING_REVIEW')).toBe('PENDING_REVIEW');
    expect(computeOverallKycStatus('ACTION_REQUIRED', 'NOT_STARTED')).toBe('ACTION_REQUIRED');
    expect(computeOverallKycStatus('APPROVED', 'REJECTED')).toBe('REJECTED');
    expect(computeOverallKycStatus('APPROVED', 'APPROVED')).toBe('APPROVED');
  });

  it('enforces email + KYC approval and tiered limits', () => {
    expect(isFinanciallyEligible({ emailVerified: false, kycStatus: 'APPROVED' })).toBe(false);
    expect(isFinanciallyEligible({ emailVerified: true, kycStatus: 'PENDING_REVIEW' })).toBe(false);
    expect(isFinanciallyEligible({ emailVerified: true, kycStatus: 'APPROVED' })).toBe(true);

    expect(getTierLimits('TIER_0', 'NGN')).toEqual({
      singleTransferMaxMinor: 0n,
      dailyTransferMaxMinor: 0n,
    });
    expect(getTierLimits('TIER_1', 'NGN').singleTransferMaxMinor).toBeGreaterThan(0n);
  });
});

describe('schedule', () => {
  it('clamps expectedSalaryDay 31 to month end in Feb and Apr', () => {
    const feb2026 = computeExpectedSalaryDates(31, new Date('2026-02-10T10:00:00Z'), 'Africa/Lagos');
    expect(feb2026.nextExpectedSalaryDate).toBe('2026-02-28');

    const febLeap = computeExpectedSalaryDates(31, new Date('2024-02-10T10:00:00Z'), 'Africa/Lagos');
    expect(febLeap.nextExpectedSalaryDate).toBe('2024-02-29');

    const apr2026 = computeExpectedSalaryDates(31, new Date('2026-04-01T10:00:00Z'), 'Africa/Lagos');
    expect(apr2026.nextExpectedSalaryDate).toBe('2026-04-30');
  });

  it('distinguishes NO_SCHEDULE_SET, AWAITED, OVERDUE_AWAITED, and RECEIVED_FOR_CYCLE', () => {
    expect(getSalaryCycleStatus(null, new Date('2026-12-10T10:00:00Z'), false)).toBe('NO_SCHEDULE_SET');
    expect(getSalaryCycleStatus(25, new Date('2026-12-10T10:00:00Z'), false)).toBe('AWAITED');
    expect(getSalaryCycleStatus(5, new Date('2026-12-10T10:00:00Z'), false)).toBe('OVERDUE_AWAITED');
    expect(getSalaryCycleStatus(5, new Date('2026-12-10T10:00:00Z'), true)).toBe('RECEIVED_FOR_CYCLE');
  });
});

describe('rbac (Option A)', () => {
  it('isolates portals and enforces least-privilege permissions', () => {
    const customer = resolveUserAuthz('CUSTOMER');
    expect(customer.portal).toBe('CUSTOMER');
    expect(customer.permissions.has('admin:overview:read')).toBe(false);

    const support = resolveUserAuthz('SUPPORT_ADMIN');
    expect(support.portal).toBe('ADMIN');
    expect(support.permissions.has('admin:users:read')).toBe(true);
    expect(support.permissions.has('admin:payin:create')).toBe(false);

    const superAdmin = resolveUserAuthz('SUPER_ADMIN');
    expect(superAdmin.portal).toBe('ADMIN');
    expect(superAdmin.permissions.has('admin:payin:create')).toBe(true);
    expect(superAdmin.permissions.has('admin:reconciliation:run')).toBe(true);
  });
});

describe('notification-policy', () => {
  it('respects opt-outs for optional events while always delivering mandatory security/KYC/failure alerts', () => {
    const optedOut: NotificationPreferenceState = {
      emailEnabled: false,
      pushEnabled: false,
      smsEnabled: false,
      salaryReceived: false,
      disbursementReceipt: false,
      splitExecutedSummary: false,
      insufficientFundsAlert: false,
      upcomingExpectedSalary: false,
      monthlySplitSummary: false,
    };

    expect(resolveNotificationDelivery('SALARY_RECEIVED', optedOut)).toEqual({
      sendInApp: true,
      sendEmail: false,
      mandatory: false,
    });
    expect(resolveNotificationDelivery('TRANSFER_FAILED_ALERT', optedOut)).toEqual({
      sendInApp: true,
      sendEmail: true,
      mandatory: true,
    });
    expect(resolveNotificationDelivery('WELCOME_VERIFY_EMAIL', optedOut)).toEqual({
      sendInApp: false,
      sendEmail: true,
      mandatory: true,
    });
  });
});
