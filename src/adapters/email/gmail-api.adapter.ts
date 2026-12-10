import { OAuth2Client } from 'google-auth-library';
import { DomainError } from '../../domain/errors.js';
import type { EmailMessage, EmailPort } from '../../ports/email.port.js';

export interface GmailAdapterConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  senderEmail: string;
  fromHeader: string;
}

function encodeRfc2822Base64Url(from: string, msg: EmailMessage): string {
  const boundary = `paysplit_${Date.now().toString(36)}`;
  const hasNonAscii = Buffer.from(msg.subject, 'utf8').some((b) => b > 127);
  const subject = hasNonAscii
    ? `=?UTF-8?B?${Buffer.from(msg.subject, 'utf8').toString('base64')}?=`
    : msg.subject;
  const raw = [
    `From: ${from}`,
    `To: ${msg.to}`,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    msg.text,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    '',
    msg.html,
    '',
    `--${boundary}--`,
  ].join('\r\n');

  return Buffer.from(raw, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export class GmailApiEmailAdapter implements EmailPort {
  public readonly providerName = 'gmail';
  private readonly oauth2Client: OAuth2Client;
  private readonly fromHeader: string;

  constructor(cfg: GmailAdapterConfig) {
    this.oauth2Client = new OAuth2Client(
      cfg.clientId,
      cfg.clientSecret,
      'https://developers.google.com/oauthplayground',
    );
    this.oauth2Client.setCredentials({ refresh_token: cfg.refreshToken });
    this.fromHeader = cfg.fromHeader || cfg.senderEmail;
  }

  public async send(message: EmailMessage): Promise<{ messageId: string }> {
    const tokenRes = await this.oauth2Client.getAccessToken();
    const accessToken = tokenRes.token;
    if (!accessToken) {
      throw new DomainError('PROVIDER_UNAVAILABLE', 'Failed to obtain Gmail OAuth access token', 502);
    }

    const raw = encodeRfc2822Base64Url(this.fromHeader, message);
    const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Gmail API error ${String(response.status)}: ${text}`);
    }

    const json = (await response.json()) as { id?: string };
    return { messageId: json.id ?? 'gmail-sent' };
  }
}
