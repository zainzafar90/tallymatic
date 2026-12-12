import { describe, expect, it } from 'vitest';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Cash ledger period boundaries', () => {
  it('keeps advance, application and later void in their own periods', async () => {
    const { request, customerId, past, line } = await shop();
    const applied = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
    const receipt = await request('sales/tranches', {
      customerId, paymentDate: past, amountMajor: '100', paymentMode: 'bank_transfer',
      bankAccountCode: NOMINAL_CODES.CURRENT_BANK, holdAsAdvance: true, allocationMode: 'pro_rata',
    });

    expect(receipt.status, await receipt.clone().text()).toBe(201);

    const { receiptId } = await receipt.json() as { receiptId: string };
    const { invoiceId } = await (await request('sales/invoices', { customerId, invoiceDate: applied, lines: [line] })).json() as { invoiceId: string };
    const allocation = await request('sales/receipts/' + receiptId + '/allocate', {
      allocationDate: applied, invoiceAllocations: [{ invoiceId, amountMajor: '100' }],
    });

    expect(allocation.status, await allocation.clone().text()).toBe(201);

    const income = async (fromDate: string, toDate = fromDate) => {
      const result = await request('reports/run', {
        engineId: 'ledger_activity', presetName: 'nominal_activities', fromDate, toDate, basis: 'cash',
      });

      expect(result.status, await result.clone().text()).toBe(200);

      const { report } = await result.json() as { report: ReportExecutionResult };

      return report.rows.filter(r => r.code === NOMINAL_CODES.SALES_INCOME);
    };

    expect(await income(past)).toEqual([]);
    expect(await income(applied)).toMatchObject([{ debit: 0, credit: 100 }]);

    const voided = await request('sales/receipts/' + receiptId + '/void', { voidDate: today, reason: 'Synthetic reversal' });

    expect(voided.status, await voided.clone().text()).toBe(200);
    expect(await income(past)).toEqual([]);
    expect(await income(applied)).toMatchObject([{ debit: 0, credit: 100 }]);
    expect(await income(today)).toMatchObject([{ debit: 100, credit: 0 }]);
    expect(await income(past, today)).toEqual([]);
  });
});
