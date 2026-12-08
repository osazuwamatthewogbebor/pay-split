export interface BankInfo {
  name: string;
  code: string;
  slug: string;
  currency: string;
  type: string;
}

export interface ResolvedBankAccount {
  accountNumber: string;
  accountName: string;
  bankCode: string;
}

export interface TransferRecipientResult {
  recipientCode: string;
  accountName: string;
  bankName: string;
}

export interface ProvisionVirtualAccountInput {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  phoneNumber: string;
}

export interface ProvisionedVirtualAccount {
  provider: string;
  customerCode: string;
  accountId: string;
  accountNumber: string;
  accountName: string;
  bankName: string;
  bankCode: string;
  status: 'PROVISIONED' | 'PENDING';
}

export interface VerifiedProviderTransaction {
  providerReference: string;
  status: 'success' | 'failed' | 'abandoned' | 'pending';
  amountMinor: bigint;
  feesMinor: bigint;
  currency: string;
  channel: string;
  customerCode?: string;
  accountNumber?: string;
  paidAt?: Date;
  metadata: Readonly<Record<string, unknown>>;
}

export interface InitiateTransferInput {
  reference: string;
  amountMinor: bigint;
  currency: string;
  recipientCode: string;
  reason: string;
}

export interface TransferResult {
  providerReference: string;
  transferCode: string;
  status: 'pending' | 'success' | 'failed' | 'reversed' | 'uncertain';
  feeMinor?: bigint;
  failureReason?: string;
  raw: Record<string, unknown>;
}

export interface PayInInitResult {
  providerReference: string;
  status: 'success' | 'pending' | 'otp_required' | 'failed';
  authorizationUrl?: string;
}

export type ParsedPaymentWebhook =
  | {
      kind: 'CHARGE_SUCCESS';
      eventKey: string;
      reference: string;
    }
  | {
      kind: 'TRANSFER_UPDATE';
      eventKey: string;
      reference: string;
      status: 'success' | 'failed' | 'reversed';
      feeMinor?: bigint;
      failureReason?: string;
    }
  | {
      kind: 'DVA_ASSIGN_UPDATE';
      eventKey: string;
      customerCode: string;
      status: 'PROVISIONED' | 'FAILED';
      accountNumber?: string;
      accountName?: string;
      bankName?: string;
      bankCode?: string;
      reason?: string;
    }
  | {
      kind: 'IGNORED';
      eventKey: string;
      eventType: string;
    };

export interface PaymentPort {
  readonly providerName: string;
  listBanks(country: string): Promise<BankInfo[]>;
  resolveBankAccount(bankCode: string, accountNumber: string): Promise<ResolvedBankAccount>;
  createTransferRecipient(params: {
    name: string;
    accountNumber: string;
    bankCode: string;
    currency: string;
  }): Promise<TransferRecipientResult>;
  provisionVirtualAccount(input: ProvisionVirtualAccountInput): Promise<ProvisionedVirtualAccount>;
  requeryVirtualAccount(params: { accountNumber: string; providerSlug: string; date?: string }): Promise<void>;
  initiateSandboxBankCharge(params: {
    email: string;
    amountMinor: bigint;
    reference: string;
    metadata: Record<string, unknown>;
  }): Promise<PayInInitResult>;
  initializeCheckoutPayIn(params: {
    email: string;
    amountMinor: bigint;
    reference: string;
    metadata: Record<string, unknown>;
  }): Promise<PayInInitResult>;
  verifyTransaction(reference: string): Promise<VerifiedProviderTransaction>;
  initiateTransfer(input: InitiateTransferInput): Promise<TransferResult>;
  verifyTransfer(reference: string): Promise<TransferResult>;
  listTransactions(params: { from: Date; to: Date }): Promise<VerifiedProviderTransaction[]>;
  listTransfers(params: { from: Date; to: Date }): Promise<TransferResult[]>;
  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean;
  parseWebhook(payload: unknown): ParsedPaymentWebhook;
}
