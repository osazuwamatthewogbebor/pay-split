import type { NotificationEventType } from '../../domain/notification-policy.js';
import type { EmailMessage } from '../../ports/email.port.js';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapPaySplitTheme(params: {
  title: string;
  badgeText: string;
  badgeTone: 'blue' | 'green' | 'amber' | 'red';
  bodyHtml: string;
  footerNote?: string;
}): string {
  const badgeColors: Record<'blue' | 'green' | 'amber' | 'red', { bg: string; fg: string }> = {
    blue: { bg: '#E8F5FE', fg: '#0B6BB5' },
    green: { bg: '#EEF5F0', fg: '#3E7A4B' },
    amber: { bg: '#FEF6E7', fg: '#9A5B00' },
    red: { bg: '#FEECEB', fg: '#B42318' },
  };
  const badge = badgeColors[params.badgeTone];

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body style="margin:0;padding:24px;background:#F9F9F9;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#171918;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#FFFFFF;border:1px solid #F2F4F7;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="background:#171918;padding:20px 28px;">
        <span style="font-size:18px;font-weight:700;color:#FFFFFF;letter-spacing:-0.02em;">PaySplit</span>
        <span style="display:inline-block;margin-left:10px;width:8px;height:8px;border-radius:999px;background:#33A7F5;"></span>
      </td>
    </tr>
    <tr>
      <td style="padding:28px;">
        <span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:600;background:${badge.bg};color:${badge.fg};">${escapeHtml(params.badgeText)}</span>
        <h1 style="margin:14px 0 12px;font-size:20px;line-height:28px;color:#131927;">${escapeHtml(params.title)}</h1>
        <div style="font-size:14px;line-height:22px;color:#344054;">${params.bodyHtml}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:18px 28px;background:#F9F9F9;border-top:1px solid #F2F4F7;font-size:12px;line-height:18px;color:#667085;">
        ${escapeHtml(params.footerNote ?? 'Automated security and transaction notification from PaySplit. Never share your OTP or password.')}
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export interface OutboxEmailPayload {
  toEmail: string;
  firstName?: string;
  data: Record<string, string | number | boolean | null | undefined>;
}

function str(val: string | number | boolean | null | undefined, fallback = ''): string {
  return val === undefined || val === null ? fallback : String(val);
}

export function renderOutboxEmail(
  eventType: NotificationEventType,
  payload: OutboxEmailPayload,
): EmailMessage {
  const firstName = str(payload.firstName, 'there');
  const d = payload.data;

  switch (eventType) {
    case 'WELCOME_VERIFY_EMAIL': {
      const otp = str(d['otp']);
      const ttl = str(d['expiresMinutes'], '15');
      return {
        to: payload.toEmail,
        subject: 'Verify your PaySplit email address',
        text: `Hi ${firstName}, your PaySplit verification code is ${otp}. It expires in ${ttl} minutes.`,
        html: wrapPaySplitTheme({
          title: `Welcome to PaySplit, ${firstName}`,
          badgeText: 'Email Verification',
          badgeTone: 'blue',
          bodyHtml: `<p>Use the 6-digit verification code below to verify your email address:</p>
            <div style="margin:18px 0;padding:14px 18px;background:#F2F4F7;border-radius:8px;font-size:26px;font-weight:700;letter-spacing:6px;color:#171918;text-align:center;">${escapeHtml(otp)}</div>
            <p style="color:#475467;">This code expires in ${escapeHtml(ttl)} minutes.</p>`,
        }),
      };
    }

    case 'KYC_RESULT': {
      const status = str(d['status']);
      const nextStep = str(d['nextStep'], 'Open your PaySplit dashboard to view details.');
      const tone = status === 'APPROVED' ? 'green' : status === 'REJECTED' ? 'red' : 'amber';
      return {
        to: payload.toEmail,
        subject: `PaySplit KYC Verification Update: ${status}`,
        text: `Hi ${firstName}, your KYC status is now ${status}. ${nextStep}`,
        html: wrapPaySplitTheme({
          title: `Verification status: ${status}`,
          badgeText: 'Identity & Liveness',
          badgeTone: tone,
          bodyHtml: `<p>Hi ${escapeHtml(firstName)}, your verification status is now <strong>${escapeHtml(status)}</strong>.</p>
            <p>${escapeHtml(nextStep)}</p>`,
        }),
      };
    }

    case 'SALARY_RECEIVED': {
      const amount = str(d['netCreditedFormatted']);
      const gross = str(d['grossFormatted']);
      const fees = str(d['totalFeesFormatted']);
      const ref = str(d['reference']);
      return {
        to: payload.toEmail,
        subject: `Salary received: ${amount}`,
        text: `Hi ${firstName}, salary of ${amount} (gross ${gross}, fees ${fees}) was confirmed. Ref: ${ref}`,
        html: wrapPaySplitTheme({
          title: `Salary Received: ${amount}`,
          badgeText: 'Confirmed Deposit',
          badgeTone: 'green',
          bodyHtml: `<p>Hi ${escapeHtml(firstName)}, an incoming salary deposit has been confirmed in your PaySplit Salary Account.</p>
            <table style="width:100%;border-collapse:collapse;margin:14px 0;font-size:13px;">
              <tr><td style="padding:6px 0;color:#667085;">Gross Received</td><td style="text-align:right;font-weight:600;">${escapeHtml(gross)}</td></tr>
              <tr><td style="padding:6px 0;color:#667085;">Total Fees</td><td style="text-align:right;">${escapeHtml(fees)}</td></tr>
              <tr><td style="padding:6px 0;color:#667085;">Net Credited</td><td style="text-align:right;font-weight:700;color:#589E67;">${escapeHtml(amount)}</td></tr>
              <tr><td style="padding:6px 0;color:#667085;">Reference</td><td style="text-align:right;">${escapeHtml(ref)}</td></tr>
            </table>`,
        }),
      };
    }

    case 'DISBURSEMENT_RECEIPT': {
      const dest = str(d['destinationName']);
      const amount = str(d['amountFormatted']);
      const fees = str(d['feeFormatted']);
      const ref = str(d['reference']);
      return {
        to: payload.toEmail,
        subject: `Disbursement Receipt: ${amount} to ${dest}`,
        text: `Receipt: ${amount} sent to ${dest} (fee ${fees}). Ref: ${ref}`,
        html: wrapPaySplitTheme({
          title: `Transfer Completed: ${amount}`,
          badgeText: 'Disbursement Receipt',
          badgeTone: 'green',
          bodyHtml: `<p>Your PaySplit disbursement to <strong>${escapeHtml(dest)}</strong> succeeded.</p>
            <p><strong>Amount:</strong> ${escapeHtml(amount)}<br/><strong>Fees:</strong> ${escapeHtml(fees)}<br/><strong>Reference:</strong> ${escapeHtml(ref)}</p>`,
        }),
      };
    }

    case 'SPLIT_EXECUTED_SUMMARY': {
      const status = str(d['status']);
      const wallets = str(d['walletAllocatedFormatted']);
      const beneficiaries = str(d['beneficiaryFormatted']);
      const remaining = str(d['remainingFormatted']);
      return {
        to: payload.toEmail,
        subject: `PaySplit Execution Summary (${status})`,
        text: `Split ${status}. Wallets: ${wallets}, Beneficiaries: ${beneficiaries}, Remaining: ${remaining}.`,
        html: wrapPaySplitTheme({
          title: `Split Execution: ${status}`,
          badgeText: 'Salary Split',
          badgeTone: status === 'SUCCESSFUL' ? 'green' : 'amber',
          bodyHtml: `<p>Hi ${escapeHtml(firstName)}, here is the summary of your salary split:</p>
            <ul>
              <li><strong>Allocated to Wallets:</strong> ${escapeHtml(wallets)}</li>
              <li><strong>Beneficiary Transfers:</strong> ${escapeHtml(beneficiaries)}</li>
              <li><strong>Remaining in Salary Account:</strong> ${escapeHtml(remaining)}</li>
            </ul>`,
        }),
      };
    }

    case 'TRANSFER_FAILED_ALERT': {
      const dest = str(d['destinationName']);
      const amount = str(d['amountFormatted']);
      const reason = str(d['reason'], 'Provider transfer declined or reversed');
      return {
        to: payload.toEmail,
        subject: `Action Required: Transfer of ${amount} to ${dest} Failed`,
        text: `Transfer of ${amount} to ${dest} failed (${reason}). Funds were returned to your Salary Account.`,
        html: wrapPaySplitTheme({
          title: 'Beneficiary Transfer Failed',
          badgeText: 'Failed Transfer Alert',
          badgeTone: 'red',
          bodyHtml: `<p>Your transfer of <strong>${escapeHtml(amount)}</strong> to <strong>${escapeHtml(dest)}</strong> could not be completed.</p>
            <p><strong>Reason:</strong> ${escapeHtml(reason)}</p>
            <p>The reserved funds (including fees) have been safely returned to your Salary Account.</p>`,
        }),
      };
    }

    case 'INSUFFICIENT_FUNDS_ALERT': {
      const ruleName = str(d['ruleName']);
      const requested = str(d['requestedFormatted']);
      const available = str(d['availableFormatted']);
      return {
        to: payload.toEmail,
        subject: `Split Rule Skipped (Insufficient Funds): ${ruleName}`,
        text: `Rule "${ruleName}" (${requested}) was skipped because available funds were ${available}.`,
        html: wrapPaySplitTheme({
          title: 'Rule Skipped — Insufficient Funds',
          badgeText: 'Split Notice',
          badgeTone: 'amber',
          bodyHtml: `<p>Rule <strong>${escapeHtml(ruleName)}</strong> required <strong>${escapeHtml(requested)}</strong>, but only <strong>${escapeHtml(available)}</strong> remained.</p>
            <p>Per PaySplit rules, it was skipped without partial execution and subsequent rules continued.</p>`,
        }),
      };
    }

    case 'UPCOMING_EXPECTED_SALARY': {
      const expectedDate = str(d['expectedDate']);
      return {
        to: payload.toEmail,
        subject: `Upcoming Expected Salary (${expectedDate})`,
        text: `Hi ${firstName}, your next expected salary date is ${expectedDate}. Active split rules will run once funds confirm.`,
        html: wrapPaySplitTheme({
          title: 'Upcoming Expected Salary Date',
          badgeText: 'Schedule Reminder',
          badgeTone: 'blue',
          bodyHtml: `<p>Hi ${escapeHtml(firstName)}, your expected monthly salary date is <strong>${escapeHtml(expectedDate)}</strong>.</p>
            <p>Automatic splits will run as soon as an incoming salary payment is confirmed in your collection account.</p>`,
        }),
      };
    }

    case 'MONTHLY_SPLIT_SUMMARY': {
      const monthLabel = str(d['monthLabel']);
      const received = str(d['totalReceivedFormatted']);
      const saved = str(d['totalWalletsFormatted']);
      const paid = str(d['totalBeneficiariesFormatted']);
      const remaining = str(d['remainingFormatted']);
      return {
        to: payload.toEmail,
        subject: `Your PaySplit Monthly Summary — ${monthLabel}`,
        text: `${monthLabel}: Received ${received}, Saved ${saved}, Beneficiaries ${paid}, Remaining ${remaining}.`,
        html: wrapPaySplitTheme({
          title: `Monthly Summary: ${monthLabel}`,
          badgeText: 'Monthly Report',
          badgeTone: 'blue',
          bodyHtml: `<p>Here is your PaySplit activity for <strong>${escapeHtml(monthLabel)}</strong>:</p>
            <ul>
              <li><strong>Salary Received:</strong> ${escapeHtml(received)}</li>
              <li><strong>Saved to Wallets:</strong> ${escapeHtml(saved)}</li>
              <li><strong>Sent to Beneficiaries:</strong> ${escapeHtml(paid)}</li>
              <li><strong>Salary Account Balance:</strong> ${escapeHtml(remaining)}</li>
            </ul>`,
        }),
      };
    }

    case 'NEW_LOGIN_SECURITY_ALERT': {
      const device = str(d['deviceLabel'], 'Unknown device');
      const ip = str(d['ipAddress'], 'Unknown IP');
      const at = str(d['loginAtIso']);
      return {
        to: payload.toEmail,
        subject: 'Security Alert: New sign-in to your PaySplit account',
        text: `New sign-in detected (${device}, IP ${ip}) at ${at}. If this wasn't you, reset your password immediately.`,
        html: wrapPaySplitTheme({
          title: 'New Sign-In Detected',
          badgeText: 'Security Alert',
          badgeTone: 'amber',
          bodyHtml: `<p>A new sign-in to your PaySplit account occurred:</p>
            <p><strong>Device:</strong> ${escapeHtml(device)}<br/><strong>IP:</strong> ${escapeHtml(ip)}<br/><strong>Time:</strong> ${escapeHtml(at)}</p>
            <p>If this was not you, revoke all sessions and change your password immediately.</p>`,
        }),
      };
    }

    case 'PASSWORD_RESET': {
      const otp = str(d['otp']);
      const ttl = str(d['expiresMinutes'], '15');
      return {
        to: payload.toEmail,
        subject: 'Reset your PaySplit password',
        text: `Your PaySplit password reset code is ${otp}. It expires in ${ttl} minutes.`,
        html: wrapPaySplitTheme({
          title: 'Password Reset Request',
          badgeText: 'Account Security',
          badgeTone: 'amber',
          bodyHtml: `<p>Use the code below to reset your password:</p>
            <div style="margin:18px 0;padding:14px 18px;background:#F2F4F7;border-radius:8px;font-size:26px;font-weight:700;letter-spacing:6px;color:#171918;text-align:center;">${escapeHtml(otp)}</div>
            <p>Expires in ${escapeHtml(ttl)} minutes. All active sessions will be signed out upon reset.</p>`,
        }),
      };
    }

    case 'PASSWORD_CHANGED': {
      return {
        to: payload.toEmail,
        subject: 'Your PaySplit password was changed',
        text: `Hi ${firstName}, your PaySplit password was changed and all prior sessions were revoked.`,
        html: wrapPaySplitTheme({
          title: 'Password Changed',
          badgeText: 'Security Notice',
          badgeTone: 'green',
          bodyHtml: `<p>Hi ${escapeHtml(firstName)}, your PaySplit password was updated successfully and all existing sessions were signed out.</p>`,
        }),
      };
    }
  }
}
