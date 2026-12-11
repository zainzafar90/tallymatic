import { formatDisplayDate } from '@tezaccount/shared';
import { A4_CONTENT_W, A4_MARGIN, formatMoney, renderPdfBuffer, type OrgLetterhead } from './pdf-core.helper.js';
import {
  drawA4Letterhead,
  drawPartyAndMetaBox,
  drawTotalsAndSignatures,
  drawVectorTable,
} from './pdf-layout.helper.js';

export interface PartyStatementPdfInput {
  org: OrgLetterhead;
  fromDate: string | null;
  toDate: string | null;
  detailed?: boolean;
  party: { name: string; accountNumber: string; phone: string; termDays: number };
  broughtForward: number;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  openByUnit: Array<{ unitName: string; remaining: number }>;
  rows: Array<{
    date: string;
    docType: string;
    details: string;
    notes?: string;
    voucherNo: string;
    debit: number;
    credit: number;
    balance: number;
    items?: Array<{ productCode: string; productName: string; qty: number; unitPrice: number; lineTotal: number }>;
  }>;
}

export async function renderPartyStatementPdf(
  kind: 'customer' | 'supplier',
  stmt: PartyStatementPdfInput
): Promise<Buffer> {
  return renderPdfBuffer({ size: 'A4', margin: A4_MARGIN }, (doc) => {
    const fmtDate = (iso: string | null | undefined) => formatDisplayDate(iso, stmt.org.dateFormat);
    const title = kind === 'customer' ? 'CUSTOMER LEDGER STATEMENT' : 'SUPPLIER LEDGER STATEMENT';
    const rangeLabel = stmt.fromDate || stmt.toDate
      ? `${stmt.fromDate ? fmtDate(stmt.fromDate) : 'Start'} to ${stmt.toDate ? fmtDate(stmt.toDate) : 'Today'}`
      : 'All-Time Running Ledger';

    let y = drawA4Letterhead(doc, stmt.org, title, stmt.party.accountNumber, rangeLabel);

    y = drawPartyAndMetaBox(
      doc,
      y,
      kind === 'customer' ? 'Customer Account' : 'Supplier Account',
      [
        stmt.party.name,
        `Account #: ${stmt.party.accountNumber}`,
        stmt.party.phone ? `Phone: ${stmt.party.phone}` : '',
      ].filter(Boolean),
      [
        ['Statement Period', rangeLabel],
        ['Credit Terms', `${stmt.party.termDays} Days`],
        ['Brought Forward', formatMoney(stmt.broughtForward, stmt.org.currency)],
        ['Closing Balance', formatMoney(stmt.closingBalance, stmt.org.currency)],
      ]
    );

    const tableRows: string[][] = [
      ['-', '-', 'Brought Forward Balance', '-', '-', formatMoney(stmt.broughtForward, '')],
    ];

    for (const r of stmt.rows) {
      const detailCell = r.notes ? `${r.details}\n${r.notes}` : r.details;

      tableRows.push([
        fmtDate(r.date),
        r.voucherNo,
        detailCell,
        r.debit > 0 ? formatMoney(r.debit, '') : '-',
        r.credit > 0 ? formatMoney(r.credit, '') : '-',
        formatMoney(r.balance, ''),
      ]);

      if (stmt.detailed && r.items && r.items.length > 0) {
        for (const it of r.items) {
          tableRows.push([
            '',
            '',
            `  - ${it.qty}x ${it.productName} (@ ${formatMoney(it.unitPrice, '')} = ${formatMoney(it.lineTotal, '')})`,
            '',
            '',
            '',
          ]);
        }
      }
    }

    y = drawVectorTable(
      doc,
      y,
      [
        { label: 'Date', width: 54 },
        { label: 'Voucher #', width: 88 },
        { label: 'Details', width: 192 },
        { label: 'Debit', width: 58, align: 'right' },
        { label: 'Credit', width: 58, align: 'right' },
        { label: 'Balance', width: A4_CONTENT_W - 450, align: 'right' },
      ],
      tableRows
    );

    const divisionNote = !stmt.toDate && stmt.openByUnit.length > 0
      ? `Current Open by Division: ${stmt.openByUnit.map((u) => `${u.unitName}: ${formatMoney(u.remaining, stmt.org.currency)}`).join(' | ')}`
      : 'Please report any discrepancy within 7 days of statement date.';

    drawTotalsAndSignatures(
      doc,
      y,
      [
        { label: 'Brought Forward', value: formatMoney(stmt.broughtForward, stmt.org.currency) },
        { label: 'Period Total Debit', value: formatMoney(stmt.totalDebit, stmt.org.currency) },
        { label: 'Period Total Credit', value: formatMoney(stmt.totalCredit, stmt.org.currency) },
        { label: 'Closing Balance', value: formatMoney(stmt.closingBalance, stmt.org.currency), bold: true, accent: true },
      ],
      ['Prepared By / Accounts', 'Party Verification'],
      divisionNote
    );
  });
}
