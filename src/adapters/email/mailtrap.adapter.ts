import type { EmailMessage, EmailPort } from '../../ports/email.port.js';

export class MailtrapEmailAdapter implements EmailPort {
  public readonly providerName = 'mailtrap';

  constructor(
    private readonly apiToken: string,
    private readonly inboxId: string,
    private readonly fromHeader: string,
  ) {}

  public async send(message: EmailMessage): Promise<{ messageId: string }> {
    const response = await fetch(`https://sandbox.api.mailtrap.io/api/send/${this.inboxId}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: { email: this.fromHeader, name: 'PaySplit' },
        to: [{ email: message.to }],
        subject: message.subject,
        text: message.text,
        html: message.html,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Mailtrap API error ${String(response.status)}: ${text}`);
    }
    const json = (await response.json()) as { message_ids?: string[] };
    return { messageId: json.message_ids?.[0] ?? 'mailtrap-sent' };
  }
}
