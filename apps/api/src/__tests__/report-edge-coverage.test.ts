import { describe, expect, it } from 'vitest';
import { reportFilters, runReportSchema } from '@tezaccount/shared';
import { buildStrictXlsxBuffer, verifyZipEntries } from '../modules/reports/ooxml-xlsx.js';
import { executeReportEngine } from '../modules/reports/report-runner.service.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { db, shop, today } from './workflow-shop.fixture.js';

it('preserves four-decimal quantities, exchange rates and three-decimal values in the spreadsheet display', () => {
  const files = verifyZipEntries(buildStrictXlsxBuffer({
    sheetName: 'Sales', title: 'By Product', columns: [{ key: 'qty', label: 'Qty', type: 'number' }],
    rows: [{ qty: 0.004 }, { qty: 1.851 }, { qty: 0.0001 }],
  }));

  expect(files['xl/worksheets/sheet1.xml']).toContain('s="2"><v>0.004</v>');
  expect(files['xl/styles.xml']).toContain('numFmtId="164" formatCode="#,##0.00########"');
  expect(files['xl/styles.xml']).toContain('<xf numFmtId="164"');
});

it('does not offer credit-only results for recency calculated from sale dates', () => {
  for (const presetName of ['sales_customer_recency', 'sales_product_recency']) {
    expect(reportFilters('sales_register', presetName).docType).toBe(false);
    expect(runReportSchema.safeParse({ engineId: 'sales_register', presetName, docType: 'SC' }).success).toBe(false);
  }
});

describe.skipIf(!process.env.RUN_PG_TESTS)('Reports by year and role', () => {
  it('keeps every year unless a specific year or date is selected', async () => {
    const { customerId, request } = await shop();
    const product = await request('masters/products', {
      code: 'W1', name: 'Work', productType: 'service', salePriceMajor: '35', purchaseCostMajor: '0',
    });
    const { product: { id: productId } } = await product.json() as { product: { id: string } };
    const year = Number(today.slice(0, 4));

    await request('platform/addons', { addonKey: 'addon_analytical', enabled: true });

    for (const invoiceDate of [year - 1 + '-12-15', today]) {
      const sale = await request('sales/invoices', { customerId, invoiceDate, lines: [{ productId, qty: 1, unitPriceMajor: '35' }] });

      expect(sale.status, await sale.clone().text()).toBe(201);
    }

    const read = async (params = {}) => {
      const res = await request('reports/run', { engineId: 'analytical_crosstab', presetName: 'sales_products_pivot', ...params });

      expect(res.status, await res.clone().text()).toBe(200);

      return (await res.json() as { report: ReportExecutionResult }).report.rows.map(r => r.year);
    };

    expect((await read()).sort()).toEqual([year - 1, year]);
    expect(await read({ year })).toEqual([year]);
    expect(await read({ toDate: year - 1 + '-12-31' })).toEqual([year - 1]);
  });

  it('requires Supplier access for balances and applies cost restrictions to statement lines', async () => {
    const { orgId } = await shop();
    const base = { engineId: 'party_statements', organizationId: orgId, actorRole: 'clerk', basis: 'accrual', dataset: 'sales' } as const;
    const actorPermissions = { sales_invoices: ['view'], customers: ['view'], cost_visibility: ['view'] };

    for (const presetName of ['supplier_summary', 'combined_summary']) {
      await expect(executeReportEngine(db, { ...base, presetName, actorPermissions })).rejects.toThrow(/suppliers/);
    }

    await expect(executeReportEngine(db, {
      ...base, actorPermissions: { suppliers: ['view'] }, presetName: 'supplier_statement_detail', hideCostAndMargin: true,
    })).rejects.toThrow(/Cost and margin/);
  });
});
