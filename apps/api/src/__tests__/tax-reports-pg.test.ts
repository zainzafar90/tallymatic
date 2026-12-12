import { describe, expect, it } from 'vitest';
import { hasReportCatalogKey, REPORT_ENGINES, resolveReportVariant, slugifyColumnLabel } from '@tezaccount/shared';
import { NOMINAL_CODES as codes } from '../modules/ledger/nominal-codes.js';
import { executeReportEngine } from '../modules/reports/report-runner.service.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { reportShop, shift } from './report-cutoff.fixture.js';
import { db, today } from './workflow-shop.fixture.js';

const engineId = 'tax_compliance';

describe.skipIf(!process.env.RUN_PG_TESTS)('Operational tax reports', () => {
  it('distinguishes rates by tax type, region, code and Organization', async () => {
    const { report, read } = await reportShop();
    const other = await reportShop();

    for (const taxType of ['GST', 'WHT', 'ADT', 'FED']) {
      const presetName = taxType.toLowerCase() + '_rates';
      const req = { engineId: taxType === 'WHT' ? 'wht_compliance' : engineId, presetName };
      const rate = { taxType, code: 'AB', name: taxType + ' Standard', ratePct: 3.25, regionCode: 'PK', additionalRatePct: 1.25 };

      await read('tax/rates', rate);
      await read('tax/rates', { ...rate, code: 'CD', regionCode: 'OTHER' });
      expect(await report({ ...req, regionCode: 'pk' })).toMatchObject([{
        name: rate.name, code: 'AB', rate: 3.25, additional: 1.25, regionCode: 'PK', status: 'active',
      }]);
      expect(await report({ ...req, rateCode: 'cd' })).toMatchObject([{ code: 'CD', regionCode: 'OTHER' }]);
      expect(await report({ ...req, regionCode: 'PK', rateCode: 'CD' })).toEqual([]);
      expect(await other.report(req)).toEqual([]);
    }
  });

  it('preserves signed GST, separate dates, line rates, credit notes and party scopes', async () => {
    const { read, report, customerId, supplierId, line, past } = await reportShop();
    const date = shift(past, 1);
    const issued = { customerId, invoiceDate: date };
    const { invoiceId } = await read<{ invoiceId: string }>('sales/invoices', {
      ...issued, lines: [{ ...line, taxRatePct: 18, qty: 2 }],
    });
    const cancelled = await read<{ invoiceId: string }>('sales/invoices', {
      ...issued, lines: [{ ...line, taxRatePct: 5 }],
    });

    await read('sales/credits', {
      invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ productId: line.productId, qty: 1 }],
    });
    await read('sales/invoices/' + cancelled.invoiceId + '/void', { voidDate: today, reason: 'Correction' });
    await read('purchases/bills', {
      supplierId, billDate: date, lines: [{ productId: line.productId, qty: 1, unitCostMajor: '100.25', taxRatePct: 12 }],
    });

    const run = (presetName: string, filters = {}) => report({ engineId, presetName, fromDate: date, toDate: today, ...filters });

    expect(await run('gst_sales_daily')).toMatchObject([
      { date, count: 2, taxable: 3000, tax: 410 }, { date: today, count: 2, taxable: -2000, tax: -230 },
    ]);
    expect(await run('gst_sales_customer', { customerIds: [customerId] })).toMatchObject([
      { account: 'CUS1', taxable: 1000, tax: 180, total: 1180 },
    ]);
    expect(await run('gst_sales_rate')).toMatchObject([{ rate: 5, count: 2, tax: 0 }, { rate: 18, count: 2, tax: 180 }]);
    expect(await run('gst_sales_lines', { productId: line.productId, docType: 'SC' })).toMatchObject([
      { product: 'Display', rate: 18, tax: -180, total: -1180 },
    ]);
    expect(await run('gst_sales_detail', { docType: 'SC' })).toMatchObject([{ docType: 'SC', tax: -180 }]);
    expect(await run('gst_bills_daily')).toMatchObject([{ date, tax: 12.03 }]);
    expect(await run('gst_bills_supplier', { supplierIds: [supplierId] })).toMatchObject([{ account: 'SUP1', total: 112.28 }]);
    expect(await run('gst_bills_detail', { supplierIds: [crypto.randomUUID()] })).toEqual([]);
    expect(await run('gst_sales_lines', { categoryId: crypto.randomUUID() })).toEqual([]);
    expect(await run('iris_h1', { productId: crypto.randomUUID() })).toEqual([]);
    expect(await run('iris_h1', { categoryId: crypto.randomUUID() })).toEqual([]);
    expect(await run('gst_detail')).toHaveLength(5);

    const { report: annual } = await read<{ report: ReportExecutionResult }>('reports/run', {
      engineId, presetName: 'gst_annual', fromDate: date, toDate: today,
    });

    expect(annual.totals).toMatchObject({ outputGst: 180, inputGst: 12.03, netPayable: 167.97 });
    expect(annual.rows[0]?.month).toBe(date.slice(0, 7));
  });

  it('reads ADT and FED only from their own posted control lines, including reversals', async () => {
    const { report, read, past } = await reportShop();
    const { journal } = await read<{ journal: { id: string } }>('accounting/journals', {
      entryDate: past, memo: 'Tax control adjustments',
      lines: [
        { accountCode: codes.CASH_ON_HAND, debitMajor: '60.03' }, { accountCode: codes.ADT_CONTROL, creditMajor: '10.01' },
        { accountCode: codes.FED_CONTROL, creditMajor: '50.02' },
      ],
    });

    await read('accounting/journals/' + journal.id + '/reverse', { reversalDate: today, reason: 'Correction' });

    for (const [presetName, value] of [['adt_annual', 10.01], ['fed_annual', 50.02]] as const) {
      expect(await report({ engineId, presetName, toDate: past })).toMatchObject([{ debit: 0, credit: value, netMovement: value }]);
      expect(await report({ engineId, presetName, fromDate: today })).toMatchObject([{ debit: value, credit: 0, netMovement: -value }]);
    }
  });

  it('resolves and exports each tax preset with translated headers and enforced member cost policy', async () => {
    const { orgId, read, request, past } = await reportShop();

    for (const engine of REPORT_ENGINES.filter(e => e.category === 'taxation')) {
      for (const { label, variant } of engine.presets) {
        const req = { engineId: engine.id, presetName: label, fromDate: past, toDate: today };
        const { report } = await read<{ report: ReportExecutionResult }>('reports/run', req);

        expect(resolveReportVariant(engine.id, report.presetName)).toBe(variant);

        for (const key of [
          'titles.' + variant, 'presets.' + variant, ...report.columns.map(c => 'columns.' + slugifyColumnLabel(c.label)),
          ...Object.keys(report.totals).map(t => 'totals.' + t),
        ]) {
          expect.soft(hasReportCatalogKey(key), key).toBe(true);
        }

        const csv = await request('reports/export', { ...req, format: 'csv' });

        expect(csv.status, variant).toBe(200);
        expect((await csv.text()).split('\r\n')[0], variant).toBe(report.columns.map(c => c.label).join(','));
      }

      await expect(executeReportEngine(db, {
        organizationId: orgId, engineId: engine.id, presetName: engine.presets.at(-1)?.label, basis: 'accrual', dataset: 'sales', hideCostAndMargin: true,
      })).rejects.toThrow(/Cost and margin/);
    }
  }, 30000);
});
