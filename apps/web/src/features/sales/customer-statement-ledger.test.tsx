import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changeAppLocale } from '../../i18n';
import { CustomerStatementLedger } from './customer-statement-ledger';
import type { CustomerStatementResponse } from './sales-activity.api';

const data: CustomerStatementResponse = {
  customer: { id: 'c1', accountNumber: 'C-001', name: 'Ali Traders', phone: '', creditLimit: 0, termDays: 0 },
  broughtForward: -500,
  totalDebit: 250,
  totalCredit: 1000.5,
  closingBalance: -1250.5,
  openByUnit: [],
  rows: [{ date: '2026-01-01', docType: 'SR', details: 'Receipt', reference: '', voucherNo: 'SR-1', debit: 0, credit: 1000.5, balance: -1250.5 }],
};

describe('CustomerStatementLedger number isolation (roman)', () => {
  beforeAll(async () => {
    await changeAppLocale('roman');
  });

  afterAll(async () => {
    await changeAppLocale('en');
  });

  it('isolates prefixless statement numbers and balances', () => {
    const html = renderToStaticMarkup(<CustomerStatementLedger data={data} currencyPrefix="Rs." />);

    expect(html).toContain('<bdi dir="ltr">-500.00</bdi>');
    expect(html).toContain('<bdi dir="ltr">-1,250.50</bdi>');
    expect(html).toContain('<bdi dir="ltr">1,000.50</bdi>');
    expect(html).toContain('Rs. -1,250.50');
  });

  it('explains fractional quantities, allocated returns and Claim credit from recorded values', () => {
    const base = { productCode: 'DS', productName: 'Display' };
    const row = { date: '2026-01-01', details: '', reference: '', debit: 0, credit: 0, balance: 0 };
    const detailed: CustomerStatementResponse = {
      ...data, detailed: true,
      rows: [
        { ...row, docType: 'SI', voucherNo: 'SI-1', items: [{
          ...base, kind: 'invoice', qty: 1.25, unitPrice: 100.01, unitPriceMinor: '10001', discountMinor: '1250',
          taxMinor: '1125', lineTotal: 123.76, lineTotalMinor: '12376',
        }] },
        { ...row, docType: 'SC', voucherNo: 'SC-1', items: [{
          ...base, kind: 'credit', qty: 0.25, unitPrice: 100.01, unitPriceMinor: '10001', taxMinor: '225',
          lineTotal: 24.75, lineTotalMinor: '2475',
        }] },
        { ...row, docType: 'CLM', voucherNo: 'CLM-1', items: [{
          ...base, kind: 'claim', qty: 1, resolution: 'invoice_credit', sourceInvoiceId: 'inv1', sourceInvoiceNumber: 'SI-1',
          sourceLineNo: 2, lineTotal: 99.01, lineTotalMinor: '9901',
        }] },
      ],
    };
    const html = renderToStaticMarkup(<CustomerStatementLedger data={detailed} currencyPrefix="Rs." />);

    expect(html).toContain('1.25 × 100.01 - 12.50 riayat + 11.25 tax = 123.76');
    expect(html).toContain('Miqdaar 0.25 · Net 22.50 + 2.25 tax = 24.75');
    expect(html).toContain('Invoice credit · SI-1 #2 · Miqdaar 1 · 99.01');
    expect(html).toContain('href="/api/sales/invoices/inv1/pdf"');
  });
});
