import type pino from 'pino';
import type { EmailMessage, EmailPort } from '../../ports/email.port.js';

export class ConsoleEmailAdapter implements EmailPort {
  public readonly providerName = 'console';
  public readonly sent: EmailMessage[] = [];

  constructor(private readonly logger?: pino.Logger) {}

  public send(message: EmailMessage): Promise<{ messageId: string }> {
    this.sent.push(message);
    this.logger?.info({ to: message.to, subject: message.subject }, 'ConsoleEmailAdapter sent email');
    return Promise.resolve({ messageId: `console-${String(this.sent.length)}` });
  }
}
