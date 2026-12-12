import { describe, expect, it } from 'vitest';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { shop } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Master field filters', () => {
  it('intersects fields before summaries, respects master scope and supports clearing', async () => {
    const { request, line, customerId, supplierId, past } = await shop();
    const patch = (path: string, values: object) => request('masters/' + path, values, crypto.randomUUID(), 'PATCH');
    const run = async (engineId: string, presetName: string, masterFields: string[][]) => {
      const res = await request('reports/run', { engineId, presetName, masterFields });

      expect(res.status, await res.clone().text()).toBe(200);

      return (await res.json() as { report: ReportExecutionResult }).report;
    };
    const east = [['Retail', 'Trade'], ['East'], [], []];
    const west = [['Retail'], ['West'], [], []];
    const customer = 'customers/' + customerId;

    expect((await request('sales/invoices', { customerId, invoiceDate: past, lines: [line] })).status).toBe(201);
    expect((await patch(customer, { customFields: [' Retail ', 'East', '', ''] })).status).toBe(200);
    expect((await patch(customer, { phone: '555' })).status).toBe(200);
    expect((await patch('suppliers/' + supplierId, { customFields: ['Retail', 'West', '', ''] })).status).toBe(200);
    expect((await patch('products/' + line.productId, { customFields: ['', '', 'Blue', ''] })).status).toBe(200);
    expect((await run('sales_register', 'sales_by_date', west)).totals).toEqual({ count: 0, total: 0 });
    expect((await run('sales_register', 'sales_by_date', east)).totals).toEqual({ count: 1, total: 1000 });
    expect((await run('purchase_payables', 'bills_by_date', west)).rows).toHaveLength(1);
    expect((await run('purchase_payables', 'bills_by_date', east)).rows).toHaveLength(0);
    expect((await run('receivables_aging', 'aged_debtors_detail', west)).totals.grandTotal).toBe(0);
    expect((await run('receivables_aging', 'aged_debtors_detail', east)).totals.grandTotal).toBe(1000);
    expect((await run('party_statements', 'customer_directory', west)).rows).toHaveLength(0);

    for (const name of ['stock_movement', 'products_list', 'stock_by_batch']) {
      expect((await run('inventory_valuation', name, [[], [], ['Blue'], []])).rows.length).toBeGreaterThan(0);
      expect((await run('inventory_valuation', name, east)).rows).toHaveLength(0);
    }

    expect((await patch(customer, { customFields: ['', '', '', ''] })).status).toBe(200);
    expect((await run('sales_register', 'sales_by_date', east)).rows).toHaveLength(0);
    expect((await patch(customer, { customFields: ['x'] })).status).toBe(400);
    expect((await request('reports/run', { engineId: 'financial_statements', masterFields: east })).status).toBe(400);
  });
});
