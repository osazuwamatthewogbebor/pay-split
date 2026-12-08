export type NotificationEventType =
  | 'WELCOME_VERIFY_EMAIL'
  | 'KYC_RESULT'
  | 'TRANSFER_FAILED_ALERT'
  | 'NEW_LOGIN_SECURITY_ALERT'
  | 'PASSWORD_RESET'
  | 'PASSWORD_CHANGED'
  | 'SALARY_RECEIVED'
  | 'DISBURSEMENT_RECEIPT'
  | 'SPLIT_EXECUTED_SUMMARY'
  | 'INSUFFICIENT_FUNDS_ALERT'
  | 'UPCOMING_EXPECTED_SALARY'
  | 'MONTHLY_SPLIT_SUMMARY';

export type OptionalPrefKey =
  | 'salaryReceived'
  | 'disbursementReceipt'
  | 'splitExecutedSummary'
  | 'insufficientFundsAlert'
  | 'upcomingExpectedSalary'
  | 'monthlySplitSummary';

export interface NotificationPreferenceState {
  emailEnabled: boolean;
  pushEnabled: boolean;
  smsEnabled: boolean;
  salaryReceived: boolean;
  disbursementReceipt: boolean;
  splitExecutedSummary: boolean;
  insufficientFundsAlert: boolean;
  upcomingExpectedSalary: boolean;
  monthlySplitSummary: boolean;
}

export type EventPolicy =
  | { category: 'MANDATORY'; label: string; sendInApp: boolean }
  | { category: 'OPTIONAL'; prefKey: OptionalPrefKey; label: string; sendInApp: boolean };

export const NOTIFICATION_EVENT_POLICIES: Readonly<Record<NotificationEventType, EventPolicy>> = {
  WELCOME_VERIFY_EMAIL: { category: 'MANDATORY', label: 'Email verification', sendInApp: false },
  KYC_RESULT: { category: 'MANDATORY', label: 'KYC verification result', sendInApp: true },
  TRANSFER_FAILED_ALERT: { category: 'MANDATORY', label: 'Failed transfer alert', sendInApp: true },
  NEW_LOGIN_SECURITY_ALERT: { category: 'MANDATORY', label: 'New login security alert', sendInApp: true },
  PASSWORD_RESET: { category: 'MANDATORY', label: 'Password reset', sendInApp: false },
  PASSWORD_CHANGED: { category: 'MANDATORY', label: 'Password changed', sendInApp: true },
  SALARY_RECEIVED: {
    category: 'OPTIONAL',
    prefKey: 'salaryReceived',
    label: 'Salary received',
    sendInApp: true,
  },
  DISBURSEMENT_RECEIPT: {
    category: 'OPTIONAL',
    prefKey: 'disbursementReceipt',
    label: 'Disbursement receipt',
    sendInApp: true,
  },
  SPLIT_EXECUTED_SUMMARY: {
    category: 'OPTIONAL',
    prefKey: 'splitExecutedSummary',
    label: 'Split execution summary',
    sendInApp: true,
  },
  INSUFFICIENT_FUNDS_ALERT: {
    category: 'OPTIONAL',
    prefKey: 'insufficientFundsAlert',
    label: 'Insufficient funds skipped rule',
    sendInApp: true,
  },
  UPCOMING_EXPECTED_SALARY: {
    category: 'OPTIONAL',
    prefKey: 'upcomingExpectedSalary',
    label: 'Upcoming expected salary',
    sendInApp: true,
  },
  MONTHLY_SPLIT_SUMMARY: {
    category: 'OPTIONAL',
    prefKey: 'monthlySplitSummary',
    label: 'Monthly split summary',
    sendInApp: true,
  },
};

export interface ResolvedDelivery {
  sendInApp: boolean;
  sendEmail: boolean;
  mandatory: boolean;
}

export function resolveNotificationDelivery(
  eventType: NotificationEventType,
  prefs: NotificationPreferenceState,
): ResolvedDelivery {
  const policy = NOTIFICATION_EVENT_POLICIES[eventType];
  if (policy.category === 'MANDATORY') {
    return {
      sendInApp: policy.sendInApp,
      sendEmail: true,
      mandatory: true,
    };
  }
  return {
    sendInApp: policy.sendInApp,
    sendEmail: prefs.emailEnabled && prefs[policy.prefKey],
    mandatory: false,
  };
}
