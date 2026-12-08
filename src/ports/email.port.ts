export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailPort {
  readonly providerName: string;
  send(message: EmailMessage): Promise<{ messageId: string }>;
}
