import { describe, expect, it } from 'vitest';
import { NOMINAL_CODES as codes } from '../modules/ledger/nominal-codes.js';
import { reportShop, shift } from './report-cutoff.fixture.js';
import { today } from './workflow-shop.fixture.js';

const engineId = 'wht_compliance';
const amounts = { amountMajor: '90', whtMajor: '10', paymentMode: 'bank_transfer', bankAccountCode: codes.CURRENT_BANK };

describe.skipIf(!process.env.RUN_PG_TESTS)('Withholding reports', () => {
  it('attributes only the split from the allocation date and handles later receipt voids', async () => {
    const { read, report, customerId, line, past } = await reportShop();
    const run = (presetName: string, filters = {}) => report({ engineId, presetName, ...filters });
    const { invoiceId } = await read<{ invoiceId: string }>('sales/invoices', {
      customerId, invoiceDate: past, lines: [{ ...line, unitPriceMajor: '50.05' }],
    });
    const { receiptId } = await read<{ receiptId: string }>('sales/tranches', {
      customerId, paymentDate: past, holdAsAdvance: true, ...amounts,
    });
    const allocationDate = shift(past, 1);

    await read('sales/receipts/' + receiptId + '/allocate', {
      allocationDate, invoiceAllocations: [{ invoiceId, amountMajor: '50.05' }],
    });
    expect(await run('wht_sales_deductions_date', { toDate: past })).toEqual([]);
    expect(await run('wht_sales_date', { toDate: past })).toMatchObject([{ allocatedWht: 0, total: 50.05 }]);
    expect(await run('wht_advance_daily', { partyId: customerId })).toMatchObject([{ date: past, cash: 90, wht: 10 }]);
    expect(await run('wht_advance_customer')).toMatchObject([{ account: 'CUS1', wht: 10 }]);
    expect(await run('wht_advance_monthly')).toMatchObject([{ month: past.slice(0, 7), wht: 10 }]);
    expect(await run('wht_advance_customer', { customerIds: [crypto.randomUUID()] })).toEqual([]);
    expect(await run('wht_advance_customer', { partyId: crypto.randomUUID() })).toEqual([]);

    const [row] = await run('wht_sales_deductions_customer', { customerIds: [customerId], toDate: allocationDate });

    expect(row).toMatchObject({ docType: 'SI', settlementDate: allocationDate, allocated: 50.05, allocatedWht: 5.01 });
    expect(await run('wht_sales_customer', { numberFrom: row?.docNumber, numberTo: row?.docNumber })).toMatchObject([{ allocatedWht: 5.01 }]);
    expect(await run('wht_sales_date', { docType: 'SC' })).toEqual([]);
    await read('sales/receipts/' + receiptId + '/void', { voidDate: today, reason: 'Correction' });
    expect(await run('wht_sales_deductions_customer')).toEqual([]);
    expect(await run('wht_sales_deductions_date', { toDate: allocationDate })).toMatchObject([{ allocatedWht: 5.01 }]);
    expect(await run('wht_advance_daily')).toMatchObject([{ date: past, wht: 10 }, { date: today, wht: -10 }]);
  });

  it('keeps Supplier rates and allocations separate, counting a bill once across two payments', async () => {
    const { read, report, billId, supplierId, past } = await reportShop();
    const run = (presetName: string, filters = {}) => report({ engineId, presetName, ...filters });

    for (const whtRateCode of ['AA', 'BB']) {
      await read('purchases/payments', { supplierId, billId, paymentDate: past, whtRateCode, ...amounts });
    }

    expect(await run('wht_bills_deductions_date')).toMatchObject([
      { total: 2400, allocatedWht: 10, allocated: 100 }, { total: null, allocatedWht: 10, allocated: 100 },
    ]);
    expect(await run('wht_bills_deductions_supplier', { rateCode: 'bb' })).toMatchObject([{ rateCode: 'BB', allocatedWht: 10 }]);
    expect(await run('wht_bills_date', { supplierIds: [supplierId] })).toMatchObject([{ docType: 'VI', allocatedWht: 20 }]);
    expect(await run('wht_bills_supplier', { supplierIds: [crypto.randomUUID()] })).toEqual([]);
    expect(await run('wht_deductions_rate')).toMatchObject([{ rateCode: 'AA', wht: 10 }, { rateCode: 'BB', wht: 10 }]);
    expect(await run('wht_deductions_rate', { rateCode: 'aa' })).toMatchObject([{ rateCode: 'AA', wht: 10 }]);
    expect(await run('wht_deductions_supplier', { supplierIds: [crypto.randomUUID()] })).toEqual([]);
    expect(await run('wht_deductions_supplier', { partyId: supplierId })).toMatchObject([{ account: 'SUP1', count: 2, wht: 20 }]);
    expect(await run('wht_deductions_daily')).toMatchObject([{ date: past, cash: 180, wht: 20 }]);
  });

  it('leaves a missing FX allocation split blank while preserving the posted base WHT on the payment', async () => {
    const { read, report, line, supplierId, past } = await reportShop();
    const foreign = { supplierId, currencyCode: 'USD', exchangeRate: '280' };
    const { bill } = await read<{ bill: { id: string } }>('purchases/bills', {
      ...foreign, billDate: past, lines: [{ productId: line.productId, qty: 1, unitCostMajor: '100' }],
    });

    await read('purchases/payments', { ...foreign, ...amounts, billId: bill.id, paymentDate: past });
    expect(await report({ engineId, presetName: 'wht_deductions_daily' })).toMatchObject([{ date: past, wht: 2800 }]);
    expect(await read('reports/run', { engineId, presetName: 'wht_bills_deductions_date' })).toMatchObject({
      report: { rows: [{ total: 28000, allocated: 28000, allocatedWht: null }], totals: { unknownWht: 1 } },
    });
  });

  it('uses journal-backed CPR payments, excludes unrelated vouchers and dates reversals separately', async () => {
    const { read, report, billId, supplierId, past } = await reportShop();
    const run = (presetName: string, filters = {}) => report({ engineId, presetName, ...filters });
    const remit = { paymentDate: past, bankAccountCode: codes.CURRENT_BANK, taxPeriod: past.slice(0, 7), amountMajor: '4.01' };
    const { payment } = await read<{ payment: { id: string } }>('tax/wht-payments', { ...remit, cprNumber: 'CPR-A' });

    await read('tax/wht-payments', { ...remit, cprNumber: 'CPR-B' });
    await read('purchases/payments', { supplierId, billId, paymentDate: past, ...amounts });
    await read('accounting/journals', {
      entryDate: past, memo: 'Unrelated WHT balance adjustment',
      lines: [{ accountCode: codes.WHT_DEDUCTIONS, debitMajor: '2' }, { accountCode: codes.CURRENT_BANK, creditMajor: '2' }],
    });
    await read('accounting/journals/' + payment.id + '/reverse', { reversalDate: today, reason: 'Correction' });
    expect(await run('wht_remittances', { fromDate: today })).toMatchObject([
      { cpr: 'CPR-A', taxPeriod: remit.taxPeriod, date: today, remitted: -4.01 },
    ]);
    expect(await run('wht_remittances_daily')).toMatchObject([
      { date: past, count: 2, remitted: 8.02 }, { date: today, count: 1, remitted: -4.01 },
    ]);
    expect(await run('wht_monthly', { toDate: past })).toMatchObject([
      { month: past.slice(0, 7), wht: 10, remitted: 8.02, netMovement: 1.98 },
    ]);
    expect(await run('wht_monthly', { fromDate: today })).toMatchObject([
      { month: today.slice(0, 7), wht: 0, remitted: -4.01, netMovement: 4.01 },
    ]);
  });
});
