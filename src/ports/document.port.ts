export interface ReceiptDocumentData {
  reference: string;
  providerReference: string | null;
  type: string;
  status: string;
  currency: string;
  grossAmountFormatted: string;
  principalFormatted: string;
  providerFeeFormatted: string;
  platformFeeFormatted: string;
  totalFeeFormatted: string;
  netAmountFormatted: string;
  sourceLabel: string;
  destinationLabel: string;
  description: string;
  createdAtIso: string;
  settledAtIso: string | null;
}

export interface StatementRowData {
  dateIso: string;
  reference: string;
  type: string;
  description: string;
  direction: 'DEBIT' | 'CREDIT';
  amountFormatted: string;
  feeFormatted: string;
  status: string;
}

export interface StatementDocumentData {
  accountOwnerName: string;
  accountNumber: string;
  currency: string;
  fromIso: string;
  toIso: string;
  openingBalanceFormatted: string;
  totalCreditsFormatted: string;
  totalDebitsFormatted: string;
  totalFeesFormatted: string;
  closingBalanceFormatted: string;
  rows: StatementRowData[];
}

export interface DocumentPort {
  renderReceiptPdf(data: ReceiptDocumentData): Promise<Buffer>;
  renderStatementPdf(data: StatementDocumentData): Promise<Buffer>;
  renderStatementCsv(data: StatementDocumentData): Promise<Buffer>;
}
