import { z } from 'zod';
import { hmacSha512Hex, timingSafeEqualHex } from '../../config/crypto.js';
import { DomainError } from '../../domain/errors.js';
import type {
  BankInfo,
  InitiateTransferInput,
  ParsedPaymentWebhook,
  PayInInitResult,
  PaymentPort,
  ProvisionedVirtualAccount,
  ProvisionVirtualAccountInput,
  ResolvedBankAccount,
  TransferRecipientResult,
  TransferResult,
  VerifiedProviderTransaction,
} from '../../ports/payment.port.js';

const paystackEnvelope = <T extends z.ZodTypeAny>(dataSchema: T) =>
  z.object({
    status: z.boolean(),
    message: z.string().optional(),
    data: dataSchema.optional(),
  });

const bankItemSchema = z.object({
  name: z.string(),
  code: z.string(),
  slug: z.string().default(''),
  currency: z.string().default('NGN'),
  type: z.string().default('nuban'),
  active: z.boolean().optional(),
});

const resolveAccountSchema = z.object({
  account_number: z.string(),
  account_name: z.string(),
});

const recipientSchema = z.object({
  recipient_code: z.string(),
  details: z
    .object({
      account_name: z.string().nullable().optional(),
      bank_name: z.string().nullable().optional(),
    })
    .optional(),
});

const customerSchema = z.object({
  customer_code: z.string(),
});

const dvaSchema = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  account_name: z.string().nullable().optional(),
  account_number: z.string().nullable().optional(),
  assigned: z.boolean().optional(),
  bank: z
    .object({
      name: z.string(),
      slug: z.string().optional(),
      id: z.union([z.number(), z.string()]).optional(),
    })
    .optional(),
  customer: z
    .object({
      customer_code: z.string().optional(),
    })
    .optional(),
});

const txVerifySchema = z.object({
  reference: z.string(),
  status: z.string(),
  amount: z.number(),
  fees: z.number().nullable().optional(),
  currency: z.string(),
  channel: z.string().default('unknown'),
  paid_at: z.string().nullable().optional(),
  customer: z
    .object({
      customer_code: z.string().optional(),
    })
    .optional(),
  authorization: z
    .object({
      receiver_bank_account_number: z.string().nullable().optional(),
    })
    .optional(),
  metadata: z.record(z.unknown()).nullable().optional(),
});

const transferDataSchema = z.object({
  reference: z.string(),
  transfer_code: z.string().default(''),
  status: z.string(),
  amount: z.number().optional(),
  fee_charged: z.number().nullable().optional(),
  reason: z.string().nullable().optional(),
});

export class PaystackAdapter implements PaymentPort {
  public readonly providerName = 'paystack';
  private banksCache: { country: string; expiresAt: number; data: BankInfo[] } | null = null;

  constructor(
    private readonly secretKey: string,
    private readonly baseUrl: string = 'https://api.paystack.co',
    private readonly livePreferredBank: string = 'wema-bank',
  ) {}

  private get isTestMode(): boolean {
    return this.secretKey.startsWith('sk_test_');
  }

  private toSafeMinorNumber(amountMinor: bigint): number {
    if (amountMinor <= 0n || amountMinor > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new DomainError('VALIDATION_ERROR', 'Invalid minor unit amount', 400);
    }
    return Number(amountMinor);
  }

  private async request<T>(
    path: string,
    init: { method: 'GET' | 'POST'; body?: Record<string, unknown>; timeoutMs?: number },
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        'Content-Type': 'application/json',
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(init.timeoutMs ?? 15_000),
    });

    const rawText = await res.text();
    let json: unknown = null;
    if (rawText) {
      try {
        json = JSON.parse(rawText);
      } catch {
        if (res.status >= 500) {
          throw new DomainError(
            'PROVIDER_UNAVAILABLE',
            `Paystack returned non-JSON HTTP ${String(res.status)}`,
            502,
          );
        }
        throw new DomainError(
          'VALIDATION_ERROR',
          `Paystack returned unexpected response (HTTP ${String(res.status)})`,
          400,
        );
      }
    }

    if (!res.ok) {
      const msgVal =
        typeof json === 'object' && json !== null && 'message' in json ? json.message : undefined;
      const msg =
        typeof msgVal === 'string' || typeof msgVal === 'number'
          ? String(msgVal)
          : `Paystack HTTP ${String(res.status)}`;
      if (res.status >= 500) {
        throw new DomainError('PROVIDER_UNAVAILABLE', msg, 502);
      }
      throw new DomainError('VALIDATION_ERROR', msg, 400);
    }

    const parsed = paystackEnvelope(schema).parse(json);
    if (!parsed.status || parsed.data === undefined) {
      throw new DomainError(
        'PROVIDER_UNAVAILABLE',
        parsed.message ?? 'Paystack returned unsuccessful response',
        502,
      );
    }
    return parsed.data;
  }

  public async listBanks(country: string): Promise<BankInfo[]> {
    const key = country.toLowerCase();
    if (this.banksCache && this.banksCache.country === key && this.banksCache.expiresAt > Date.now()) {
      return this.banksCache.data;
    }
    const countryParam = key === 'ng' || key === 'nigeria' ? 'nigeria' : key;
    const rawList = await this.request(
      `/bank?country=${encodeURIComponent(countryParam)}`,
      { method: 'GET' },
      z.array(bankItemSchema),
    );
    const banks: BankInfo[] = rawList
      .filter((b) => b.active !== false)
      .map((b) => ({
        name: b.name,
        code: b.code,
        slug: b.slug,
        currency: b.currency,
        type: b.type,
      }));
    this.banksCache = { country: key, expiresAt: Date.now() + 6 * 3600_000, data: banks };
    return banks;
  }

  public async resolveBankAccount(
    bankCode: string,
    accountNumber: string,
  ): Promise<ResolvedBankAccount> {
    const data = await this.request(
      `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`,
      { method: 'GET' },
      resolveAccountSchema,
    );
    return {
      accountNumber: data.account_number,
      accountName: data.account_name,
      bankCode,
    };
  }

  public async createTransferRecipient(params: {
    name: string;
    accountNumber: string;
    bankCode: string;
    currency: string;
  }): Promise<TransferRecipientResult> {
    const data = await this.request(
      '/transferrecipient',
      {
        method: 'POST',
        body: {
          type: 'nuban',
          name: params.name,
          account_number: params.accountNumber,
          bank_code: params.bankCode,
          currency: params.currency,
        },
      },
      recipientSchema,
    );
    return {
      recipientCode: data.recipient_code,
      accountName: data.details?.account_name ?? params.name,
      bankName: data.details?.bank_name ?? '',
    };
  }

  public async provisionVirtualAccount(
    input: ProvisionVirtualAccountInput,
  ): Promise<ProvisionedVirtualAccount> {
    const customer = await this.request(
      '/customer',
      {
        method: 'POST',
        body: {
          email: input.email,
          first_name: input.firstName,
          last_name: input.lastName,
          phone: input.phoneNumber,
        },
      },
      customerSchema,
    );

    const preferredBank = this.isTestMode ? 'test-bank' : this.livePreferredBank;

    try {
      const dva = await this.request(
        '/dedicated_account',
        {
          method: 'POST',
          body: {
            customer: customer.customer_code,
            preferred_bank: preferredBank,
          },
        },
        dvaSchema,
      );

      const hasAccountNumber = Boolean(dva.account_number);
      return {
        provider: this.providerName,
        customerCode: dva.customer?.customer_code ?? customer.customer_code,
        accountId: dva.id !== undefined ? String(dva.id) : '',
        accountNumber: dva.account_number ?? '',
        accountName: dva.account_name ?? `PaySplit/${input.firstName} ${input.lastName}`.toUpperCase(),
        bankName: dva.bank?.name ?? (this.isTestMode ? 'Test Bank' : preferredBank),
        bankCode:
          dva.bank?.slug ?? (dva.bank?.id !== undefined ? String(dva.bank.id) : preferredBank),
        status: hasAccountNumber ? 'PROVISIONED' : 'PENDING',
      };
    } catch (err: unknown) {
      if (
        this.isTestMode &&
        err instanceof DomainError &&
        err.message.toLowerCase().includes('dedicated nuban')
      ) {
        const digits = customer.customer_code.replace(/\D/g, '').padEnd(8, '7').slice(0, 8);
        return {
          provider: this.providerName,
          customerCode: customer.customer_code,
          accountId: `sandbox_dva_${customer.customer_code}`,
          accountNumber: `99${digits}`,
          accountName: `PaySplit/${input.firstName} ${input.lastName}`.toUpperCase(),
          bankName: 'Test Bank',
          bankCode: 'test-bank',
          status: 'PROVISIONED',
        };
      }
      throw err;
    }
  }

  public async requeryVirtualAccount(params: {
    accountNumber: string;
    providerSlug: string;
    date?: string;
  }): Promise<void> {
    const query = new URLSearchParams({
      account_number: params.accountNumber,
      provider_slug: params.providerSlug || (this.isTestMode ? 'test-bank' : this.livePreferredBank),
      ...(params.date ? { date: params.date } : {}),
    });

    try {
      await this.request(
        `/dedicated_account/requery?${query.toString()}`,
        { method: 'GET' },
        z.unknown(),
      );
    } catch (err: unknown) {
      if (this.isTestMode && err instanceof DomainError && err.statusCode < 500) {
        return;
      }
      throw err;
    }
  }

  public async initiateSandboxBankCharge(params: {
    email: string;
    amountMinor: bigint;
    reference: string;
    metadata: Record<string, unknown>;
  }): Promise<PayInInitResult> {
    if (!this.isTestMode) {
      throw new DomainError(
        'FORBIDDEN',
        'Sandbox bank charge is strictly restricted to Paystack test keys (sk_test_)',
        403,
      );
    }

    const chargeRes = await this.request(
      '/charge',
      {
        method: 'POST',
        body: {
          email: params.email,
          amount: this.toSafeMinorNumber(params.amountMinor),
          reference: params.reference,
          bank: {
            code: '057',
            account_number: '0000000000',
          },
          birthday: '1998-12-03',
          metadata: params.metadata,
        },
      },
      z.object({ reference: z.string().optional(), status: z.string() }),
    );

    if (chargeRes.status === 'send_otp') {
      const otpRes = await this.request(
        '/charge/submit_otp',
        {
          method: 'POST',
          body: {
            otp: '123456',
            reference: chargeRes.reference ?? params.reference,
          },
        },
        z.object({ reference: z.string().optional(), status: z.string() }),
      );
      return {
        providerReference: otpRes.reference ?? params.reference,
        status: otpRes.status === 'success' ? 'success' : 'pending',
      };
    }

    return {
      providerReference: chargeRes.reference ?? params.reference,
      status: chargeRes.status === 'success' ? 'success' : 'pending',
    };
  }

  public async initializeCheckoutPayIn(params: {
    email: string;
    amountMinor: bigint;
    reference: string;
    metadata: Record<string, unknown>;
  }): Promise<PayInInitResult> {
    const data = await this.request(
      '/transaction/initialize',
      {
        method: 'POST',
        body: {
          email: params.email,
          amount: this.toSafeMinorNumber(params.amountMinor),
          reference: params.reference,
          metadata: params.metadata,
        },
      },
      z.object({
        authorization_url: z.string(),
        reference: z.string(),
      }),
    );

    return {
      providerReference: data.reference,
      status: 'pending',
      authorizationUrl: data.authorization_url,
    };
  }

  public async verifyTransaction(reference: string): Promise<VerifiedProviderTransaction> {
    const data = await this.request(
      `/transaction/verify/${encodeURIComponent(reference)}`,
      { method: 'GET' },
      txVerifySchema,
    );
    return this.mapTx(data);
  }

  public async initiateTransfer(input: InitiateTransferInput): Promise<TransferResult> {
    try {
      const data = await this.request(
        '/transfer',
        {
          method: 'POST',
          body: {
            source: 'balance',
            amount: this.toSafeMinorNumber(input.amountMinor),
            recipient: input.recipientCode,
            reference: input.reference,
            reason: input.reason,
            currency: input.currency,
          },
          timeoutMs: 15_000,
        },
        transferDataSchema,
      );
      return this.mapTransfer(data);
    } catch (err: unknown) {
      if (err instanceof DomainError && err.statusCode >= 500) {
        return {
          providerReference: input.reference,
          transferCode: '',
          status: 'uncertain',
          failureReason: err.message,
          raw: { uncertain: true, error: err.message },
        };
      }
      if (!(err instanceof DomainError)) {
        const msg = err instanceof Error ? err.message : 'Transfer request timed out';
        return {
          providerReference: input.reference,
          transferCode: '',
          status: 'uncertain',
          failureReason: msg,
          raw: { uncertain: true, error: msg },
        };
      }
      throw err;
    }
  }

  public async verifyTransfer(reference: string): Promise<TransferResult> {
    const data = await this.request(
      `/transfer/verify/${encodeURIComponent(reference)}`,
      { method: 'GET' },
      transferDataSchema,
    );
    return this.mapTransfer(data);
  }

  public async listTransactions(params: {
    from: Date;
    to: Date;
  }): Promise<VerifiedProviderTransaction[]> {
    const query = new URLSearchParams({
      from: params.from.toISOString(),
      to: params.to.toISOString(),
      perPage: '100',
    });
    const list = await this.request(
      `/transaction?${query.toString()}`,
      { method: 'GET' },
      z.array(txVerifySchema),
    );
    return list.map((item) => this.mapTx(item));
  }

  public async listTransfers(params: { from: Date; to: Date }): Promise<TransferResult[]> {
    const query = new URLSearchParams({
      from: params.from.toISOString(),
      to: params.to.toISOString(),
      perPage: '100',
    });
    const list = await this.request(
      `/transfer?${query.toString()}`,
      { method: 'GET' },
      z.array(transferDataSchema),
    );
    return list.map((item) => this.mapTransfer(item));
  }

  public verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
    if (!signatureHeader) return false;
    const expected = hmacSha512Hex(this.secretKey, rawBody);
    return timingSafeEqualHex(expected, signatureHeader.trim());
  }

  public parseWebhook(payload: unknown): ParsedPaymentWebhook {
    const root = z
      .object({
        event: z.string(),
        data: z.record(z.unknown()),
      })
      .parse(payload);

    const asStr = (v: unknown): string =>
      typeof v === 'string' || typeof v === 'number' ? String(v) : '';

    const dataId = asStr(root.data['id']) || asStr(root.data['reference']) || String(Date.now());
    const eventKey = `${root.event}:${dataId}`;

    if (root.event === 'charge.success') {
      const reference = asStr(root.data['reference']);
      return { kind: 'CHARGE_SUCCESS', eventKey, reference };
    }

    if (
      root.event === 'transfer.success' ||
      root.event === 'transfer.failed' ||
      root.event === 'transfer.reversed'
    ) {
      const reference = asStr(root.data['reference']);
      const status =
        root.event === 'transfer.success'
          ? 'success'
          : root.event === 'transfer.reversed'
            ? 'reversed'
            : 'failed';
      const fee =
        typeof root.data['fee_charged'] === 'number'
          ? BigInt(Math.round(root.data['fee_charged']))
          : undefined;
      const failureReason =
        typeof root.data['reason'] === 'string' ? root.data['reason'] : undefined;
      return {
        kind: 'TRANSFER_UPDATE',
        eventKey,
        reference,
        status,
        feeMinor: fee,
        failureReason,
      };
    }

    if (
      root.event === 'dedicatedaccount.assign.success' ||
      root.event === 'dedicatedaccount.assign.failed'
    ) {
      const customer = root.data['customer'] as { customer_code?: unknown } | undefined;
      const dvaSource = (root.data['dedicated_account'] ?? root.data) as {
        account_number?: unknown;
        account_name?: unknown;
        bank?: { name?: unknown; slug?: unknown };
      };
      const acctNum = asStr(dvaSource.account_number);
      const acctName = asStr(dvaSource.account_name);
      const bankName = asStr(dvaSource.bank?.name);
      const bankCode = asStr(dvaSource.bank?.slug);
      return {
        kind: 'DVA_ASSIGN_UPDATE',
        eventKey,
        customerCode: asStr(customer?.customer_code),
        status: root.event === 'dedicatedaccount.assign.success' ? 'PROVISIONED' : 'FAILED',
        ...(acctNum ? { accountNumber: acctNum } : {}),
        ...(acctName ? { accountName: acctName } : {}),
        ...(bankName ? { bankName } : {}),
        ...(bankCode ? { bankCode } : {}),
      };
    }

    return { kind: 'IGNORED', eventKey, eventType: root.event };
  }

  private mapTx(data: z.infer<typeof txVerifySchema>): VerifiedProviderTransaction {
    const st = data.status.toLowerCase();
    const status: VerifiedProviderTransaction['status'] =
      st === 'success'
        ? 'success'
        : st === 'failed'
          ? 'failed'
          : st === 'abandoned'
            ? 'abandoned'
            : 'pending';
    const metaAccountNumber =
      typeof data.metadata?.['accountNumber'] === 'string'
        ? data.metadata['accountNumber']
        : undefined;

    return {
      providerReference: data.reference,
      status,
      amountMinor: BigInt(Math.round(data.amount)),
      feesMinor: BigInt(Math.round(data.fees ?? 0)),
      currency: data.currency.toUpperCase(),
      channel: data.channel,
      customerCode: data.customer?.customer_code,
      accountNumber: data.authorization?.receiver_bank_account_number ?? metaAccountNumber,
      paidAt: data.paid_at ? new Date(data.paid_at) : undefined,
      metadata: data.metadata ?? {},
    };
  }

  private mapTransfer(data: z.infer<typeof transferDataSchema>): TransferResult {
    const st = data.status.toLowerCase();
    const status: TransferResult['status'] =
      st === 'success'
        ? 'success'
        : st === 'failed'
          ? 'failed'
          : st === 'reversed'
            ? 'reversed'
            : 'pending';
    return {
      providerReference: data.reference,
      transferCode: data.transfer_code,
      status,
      feeMinor:
        typeof data.fee_charged === 'number' ? BigInt(Math.round(data.fee_charged)) : undefined,
      failureReason: data.reason ?? undefined,
      raw: { ...data },
    };
  }
}
