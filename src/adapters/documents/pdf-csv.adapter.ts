import PDFDocument from 'pdfkit';
import { stringify } from 'csv-stringify/sync';
import type {
  DocumentPort,
  ReceiptDocumentData,
  StatementDocumentData,
} from '../../ports/document.port.js';

function collectPdfBuffer(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 48, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    doc.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    doc.on('error', reject);
    build(doc);
    doc.end();
  });
}

export class PdfCsvDocumentAdapter implements DocumentPort {
  public renderReceiptPdf(data: ReceiptDocumentData): Promise<Buffer> {
    return collectPdfBuffer((doc) => {
      doc.rect(0, 0, doc.page.width, 72).fill('#171918');
      doc.fillColor('#FFFFFF').fontSize(20).text('PaySplit', 48, 24);
      doc.fillColor('#33A7F5').fontSize(10).text('TRANSACTION RECEIPT', 48, 48);

      doc.moveDown(2.5).fillColor('#131927').fontSize(16).text(data.netAmountFormatted);
      doc.fillColor('#589E67').fontSize(11).text(`Status: ${data.status}  |  ${data.type}`);

      doc.moveDown(1.2).strokeColor('#F2F4F7').moveTo(48, doc.y).lineTo(547, doc.y).stroke();
      doc.moveDown(0.8);

      const rows: Array<[string, string]> = [
        ['Reference', data.reference],
        ['Provider Reference', data.providerReference ?? 'N/A'],
        ['Source', data.sourceLabel],
        ['Destination', data.destinationLabel],
        ['Currency', data.currency],
        ['Principal Amount', data.principalFormatted],
        ['Provider Fee', data.providerFeeFormatted],
        ['Platform Fee', data.platformFeeFormatted],
        ['Total Fee', data.totalFeeFormatted],
        ['Gross Amount', data.grossAmountFormatted],
        ['Description', data.description],
        ['Created At', data.createdAtIso],
        ['Settled At', data.settledAtIso ?? 'Pending'],
      ];

      for (const [label, value] of rows) {
        doc.fillColor('#667085').fontSize(10).text(label, 48, doc.y, { continued: true, width: 180 });
        doc.fillColor('#171918').text(`  ${value}`, { align: 'right' });
        doc.moveDown(0.35);
      }

      doc.moveDown(2).fillColor('#667085').fontSize(9).text(
        'Generated from PaySplit immutable double-entry ledger records.',
        { align: 'center' },
      );
    });
  }

  public renderStatementPdf(data: StatementDocumentData): Promise<Buffer> {
    return collectPdfBuffer((doc) => {
      doc.rect(0, 0, doc.page.width, 72).fill('#171918');
      doc.fillColor('#FFFFFF').fontSize(20).text('PaySplit Account Statement', 48, 24);
      doc.fillColor('#929AB5').fontSize(10).text(`${data.fromIso} to ${data.toIso}`, 48, 48);

      doc.moveDown(2.2).fillColor('#171918').fontSize(11);
      doc.text(`Account Holder: ${data.accountOwnerName}`);
      doc.text(`Salary Account: ${data.accountNumber} (${data.currency})`);
      doc.moveDown(0.8);

      doc.fillColor('#344054').fontSize(10);
      doc.text(
        `Opening: ${data.openingBalanceFormatted}   |   Credits: ${data.totalCreditsFormatted}   |   Debits: ${data.totalDebitsFormatted}   |   Fees: ${data.totalFeesFormatted}   |   Closing: ${data.closingBalanceFormatted}`,
      );
      doc.moveDown(1);

      for (const row of data.rows) {
        if (doc.y > 740) doc.addPage();
        doc
          .fillColor('#171918')
          .fontSize(9)
          .text(
            `${row.dateIso} | ${row.reference} | ${row.type} | ${row.direction} ${row.amountFormatted} (Fee: ${row.feeFormatted}) | ${row.status}`,
          );
        doc.fillColor('#667085').fontSize(8).text(`   ${row.description}`);
        doc.moveDown(0.3);
      }
    });
  }

  public renderStatementCsv(data: StatementDocumentData): Promise<Buffer> {
    const headerSummary = [
      ['PaySplit Account Statement'],
      ['Account Owner', data.accountOwnerName],
      ['Salary Account', data.accountNumber],
      ['Currency', data.currency],
      ['Period', `${data.fromIso} to ${data.toIso}`],
      ['Opening Balance', data.openingBalanceFormatted],
      ['Total Credits', data.totalCreditsFormatted],
      ['Total Debits', data.totalDebitsFormatted],
      ['Total Fees', data.totalFeesFormatted],
      ['Closing Balance', data.closingBalanceFormatted],
      [],
      ['Date', 'Reference', 'Type', 'Direction', 'Amount', 'Fee', 'Status', 'Description'],
    ];

    const bodyRows = data.rows.map((r) => [
      r.dateIso,
      r.reference,
      r.type,
      r.direction,
      r.amountFormatted,
      r.feeFormatted,
      r.status,
      r.description,
    ]);

    const csv = stringify([...headerSummary, ...bodyRows]);
    return Promise.resolve(Buffer.from(csv, 'utf8'));
  }
}
