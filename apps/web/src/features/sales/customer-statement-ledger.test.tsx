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

describe('CustomerStatementLedger number isolation (ur)', () => {
  beforeAll(async () => {
    await changeAppLocale('ur');
  });

  afterAll(async () => {
    await changeAppLocale('en');
  });

  it('isolates prefixless statement numbers and balances', () => {
    const html = renderToStaticMarkup(<CustomerStatementLedger data={data} currencyPrefix="روپے" />);

    expect(html).toContain('<bdi dir="ltr">-500.00</bdi>');
    expect(html).toContain('<bdi dir="ltr">-1,250.50</bdi>');
    expect(html).toContain('<bdi dir="ltr">1,000.50</bdi>');
    expect(html).toContain('روپے \u2066-1,250.50\u2069');
  });
});
