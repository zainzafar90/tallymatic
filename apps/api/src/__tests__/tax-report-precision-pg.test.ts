import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, organizations, salesInvoices, withTenantTx } from '@tezaccount/db';
import { NOMINAL_CODES as codes } from '../modules/ledger/nominal-codes.js';
import { verifyZipEntries } from '../modules/reports/ooxml-xlsx.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { reportShop } from './report-cutoff.fixture.js';
import { db, today } from './workflow-shop.fixture.js';

const cases = [
  { baseCurrency: 'JPY', taxable: 12350, tax: 1235, total: 13585, cash: 10000, paid: 123, net: 1112 },
  { baseCurrency: 'KWD', taxable: 12.35, tax: 1.235, total: 13.585, cash: 10, paid: 0.123, net: 1.112 },
];

async function setup(baseCurrency: string) {
  const fixture = await reportShop();
  const { orgId, request, customerId, read, line, supplierId } = fixture;

  await withTenantTx(db, orgId, async tx => {
    await tx.update(organizations).set({ baseCurrency }).where(eq(organizations.id, orgId));
    await tx.update(accounts).set({ currencyCode: baseCurrency }).where(eq(accounts.organizationId, orgId));
  });

  const patch = (path: string, area: string) =>
    request('masters/' + path, { customFields: ['Trade', area, '', ''] }, crypto.randomUUID(), 'PATCH');

  expect((await patch('customers/' + customerId, 'East')).status).toBe(200);
  expect((await patch('suppliers/' + supplierId, 'West')).status).toBe(200);

  const item = { productId: line.productId, qty: 1, taxRatePct: 10 };
  const { bill } = await read<{ bill: { id: string } }>('purchases/bills', {
    supplierId, billDate: today, lines: [{ ...item, unitCostMinor: '12350' }],
  });

  const { invoiceId } = await read<{ invoiceId: string }>('sales/invoices', {
    customerId, invoiceDate: today, lines: [{ ...item, unitPriceMinor: '12350' }],
  });

  function input(presetName: string, filters = {}) {
    return {
      engineId: presetName.startsWith('wht_') ? 'wht_compliance' : 'tax_compliance',
      presetName, fromDate: today, toDate: today, ...filters,
    };
  }

  async function run(presetName: string, filters = {}) {
    return (await read<{ report: ReportExecutionResult }>('reports/run', input(presetName, filters))).report;
  }

  return { ...fixture, run, input, billId: bill.id, invoiceId };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Tax reporting by Organization base currency', () => {
  it('intersects document branches and rejects branch filters on Organization rate lists', async () => {
    const { run, input, request, orgId, invoiceId } = await setup('KWD');
    const [invoice] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoices).where(eq(salesInvoices.id, invoiceId)));

    expect(invoice?.branchId).toBeTruthy();

    for (const name of ['gst_summary', 'gst_sales_lines', 'gst_bills_daily', 'wht_sales_date', 'wht_bills_supplier']) {
      const branchId = crypto.randomUUID();

      expect.soft((await run(name, { branchId })).rows, name).toEqual([]);
      expect((await run(name, { branchId: invoice?.branchId })).rows.length, name).toBeGreaterThan(0);
    }

    for (const name of ['gst_summary', 'gst_detail', 'gst_annual']) {
      for (const filter of [{ partyId: crypto.randomUUID() }, { customerIds: [crypto.randomUUID()] }, { supplierIds: [crypto.randomUUID()] }]) {
        expect((await request('reports/run', input(name, filter))).status, name).toBe(400);
      }
    }

    for (const name of ['wht_monthly', 'wht_remittances', 'wht_remittances_daily']) {
      for (const filter of [{ partyId: crypto.randomUUID() }, { supplierIds: [crypto.randomUUID()] }, { rateCode: 'ABC' }]) {
        expect((await request('reports/run', input(name, filter))).status, name).toBe(400);
      }
    }

    for (const name of ['wht_rates', 'gst_rates', 'fed_rates', 'adt_rates']) {
      const { engineId, presetName } = input(name);

      const body = { engineId, presetName, branchId: crypto.randomUUID() };

      expect((await request('reports/run', body)).status, name).toBe(400);
      expect((await request('reports/export', { ...body, format: 'csv' })).status, name).toBe(400);
    }
  });

  it.each(cases)('reconciles $baseCurrency Customer withholding with linked Invoices', async ({ baseCurrency, total, tax, cash }) => {
    const { read, run, customerId, invoiceId } = await setup(baseCurrency);

    await read('sales/tranches', {
      customerId, invoiceId, paymentDate: today, paymentMode: 'bank_transfer', bankAccountCode: codes.CURRENT_BANK,
      amountMinor: '10000', whtMinor: '1235',
    });

    for (const name of ['wht_sales_deductions_date', 'wht_sales_deductions_customer', 'wht_sales_date', 'wht_sales_customer']) {
      const result = await run(name, { masterFields: [['Trade'], ['East'], [], []] });

      expect(result.rows, name).toMatchObject([{ allocatedWht: tax, total }]);
      expect(result.totals, name).toMatchObject({ allocatedWht: tax, total, unknownWht: 0 });
      expect((await run(name, { masterFields: [['Trade'], ['West'], [], []] })).rows).toEqual([]);
    }

    for (const name of ['wht_advance_daily', 'wht_advance_monthly', 'wht_advance_customer']) {
      expect((await run(name)).rows, name).toMatchObject([{ cash, wht: tax }]);
    }

    expect((await run('wht_advance_unrated')).rows).toMatchObject([{ wht: tax }]);
  });

  it.each(cases)('displays $baseCurrency across GST movements, rates, IRIS and CSV', async ({ baseCurrency, taxable, tax, total }) => {
    const { run, input, request, line } = await setup(baseCurrency);
    const east = { masterFields: [['Trade'], ['East'], [], []] };
    const west = { masterFields: [['Trade'], ['West'], [], []] };

    for (const name of ['gst_sales_detail', 'gst_sales_rate', 'gst_sales_lines', 'gst_sales_customer', 'gst_sales_daily',
      'gst_bills_detail', 'gst_bills_supplier', 'gst_bills_daily']) {
      const sales = name.startsWith('gst_sales');
      const result = await run(name, sales ? east : west);

      expect(result.rows, name).toMatchObject([{ taxable, tax, total }]);
      expect(result.totals, name).toMatchObject({ taxable, tax, total });
      expect((await run(name, sales ? west : east)).rows).toEqual([]);
    }

    expect((await run('gst_sales_rate', { productId: line.productId })).rows).toMatchObject([{ rate: 10, count: 1 }]);
    expect((await run('gst_sales_lines', { productId: crypto.randomUUID() })).rows).toEqual([]);

    for (const name of ['gst_summary', 'gst_detail', 'gst_annual']) {
      const result = await run(name);

      expect(result.totals, name).toMatchObject({ inputGst: tax, outputGst: tax, netPayable: 0 });
      expect(result.rows[0], name).toMatchObject(name === 'gst_annual' ? { salesBase: taxable, purchaseBase: taxable } : { total, tax });
    }

    expect((await run('iris_h1')).rows).toMatchObject([{ soldQty: 1, outputSalesTax: tax, soldTaxableValue: taxable }]);
    expect((await run('iris_j')).rows).toMatchObject([{ billCount: 1, inputSalesTax: tax, taxablePurchases: taxable }]);

    const csv = await request('reports/export', input('gst_sales_detail', { ...east, format: 'csv' }));

    expect(csv.status).toBe(200);
    expect(await csv.text()).toContain([taxable, tax, total].join(','));

    const sheet = await request('reports/export', input('gst_sales_detail', { ...east, format: 'xlsx' }));

    expect(sheet.status).toBe(200);
    const entries = verifyZipEntries(Buffer.from(await sheet.arrayBuffer()));

    expect(entries['xl/worksheets/sheet1.xml']).toContain('<v>' + tax + '</v>');
  });

  it.each(cases)('preserves $baseCurrency WHT links, remittances, and missing control rates', async ({
    baseCurrency, total, tax, cash, paid, net,
  }) => {
    const { run, read, billId, supplierId } = await setup(baseCurrency);
    const bankAccountCode = codes.CURRENT_BANK;

    await read('purchases/payments', {
      supplierId, billId, paymentDate: today, paymentMode: 'bank_transfer', bankAccountCode,
      amountMinor: '10000', whtMinor: '1235', whtRateCode: 'KNOWN',
    });
    await read('tax/wht-payments', { paymentDate: today, bankAccountCode, amountMinor: '123', taxPeriod: today.slice(0, 7), cprNumber: 'CPR' });

    for (const name of ['wht_summary', 'wht_deductions_daily', 'wht_deductions_rate', 'wht_deductions_supplier']) {
      expect((await run(name)).rows, name).toMatchObject([{ cash, wht: tax }]);
    }

    for (const name of ['wht_bills_date', 'wht_bills_supplier', 'wht_bills_deductions_date', 'wht_bills_deductions_supplier']) {
      const result = await run(name, { masterFields: [['Trade'], ['West'], [], []] });

      expect(result.rows, name).toMatchObject([{ allocatedWht: tax, total }]);
      expect(result.totals, name).toMatchObject({ allocatedWht: tax, total, unknownWht: 0 });
      expect((await run(name, { masterFields: [['Trade'], ['East'], [], []] })).rows).toEqual([]);
    }

    expect((await run('wht_bills_deductions_date', { rateCode: 'other' })).rows).toEqual([]);
    expect((await run('wht_remittances')).rows).toMatchObject([{ remitted: paid }]);
    expect((await run('wht_remittances_daily')).totals).toMatchObject({ remitted: paid });
    expect((await run('wht_monthly')).totals).toMatchObject({ wht: tax, remitted: paid, netMovement: net });
    expect((await run('iris_j')).rows).toMatchObject([{ whtWithheld: tax }]);

    await read('accounting/journals', {
      entryDate: today, memo: 'Tax control evidence',
      lines: [
        { accountCode: codes.CASH_ON_HAND, debitMinor: '2470' },
        { accountCode: codes.ADT_CONTROL, creditMinor: '1235' },
        { accountCode: codes.FED_CONTROL, creditMinor: '1235' },
      ],
    });

    for (const type of ['adt', 'fed']) {
      expect((await run(type + '_annual')).totals).toMatchObject({ credit: tax, netMovement: tax });
      expect((await run(type + '_control_rate')).rows).toMatchObject([{ credit: tax, missingRateLinks: 1, rateCode: null }]);
      expect((await run(type + '_control_detail', { branchId: crypto.randomUUID() })).rows).toEqual([]);
    }
  });
});
