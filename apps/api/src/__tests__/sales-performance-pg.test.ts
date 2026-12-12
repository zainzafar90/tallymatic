import { describe, expect, it } from 'vitest';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Customer and Product performance', () => {
  it('separates signed amounts, distinct Customers, fields, returns and last-sale dates', async () => {
    const { request, line, customerId, past } = await shop();
    const report = async (presetName: string, params: object = {}) => {
      const r = await request('reports/run', { engineId: 'sales_register', presetName, ...params });

      expect(r.status, await r.clone().text()).toBe(200);

      return (await r.json() as { report: ReportExecutionResult }).report;
    };
    const staff = await request('workforce/employees', { code: 'A1', name: 'Rashid' });
    const { employee: { id: salespersonId } } = await staff.json() as { employee: { id: string } };
    const invoice = await request('sales/invoices', { customerId, salespersonId, invoiceDate: past, lines: [{ ...line, qty: 3 }] });
    const { invoiceId } = await invoice.json() as { invoiceId: string };

    expect((await request('sales/credits', {
      invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ productId: line.productId, qty: 2 }],
    })).status).toBe(201);

    for (const [path, label] of [['customers/' + customerId, 'Retail'], ['products/' + line.productId, 'Local']]) {
      const result = await request('masters/' + path, { customFields: ['', label, '', ''] }, crypto.randomUUID(), 'PATCH');

      expect(result.status).toBe(200);
    }

    const amounts = { qty: 1, gross: 3000, credits: 2000, total: 1000, invoices: 1, products: 1, customers: 1 };

    expect((await report('sales_customer_performance', { salespersonId })).rows).toMatchObject([amounts]);
    expect((await report('sales_product_performance', { categoryId: crypto.randomUUID() })).rows).toEqual([]);
    expect((await report('sales_customer_recency', { toDate: today })).rows).toMatchObject([{ ...amounts, days: 4 }]);
    expect((await report('sales_product_recency', { toDate: past })).rows).toMatchObject([{ qty: 3, days: 0, total: 3000 }]);
    expect((await report('sales_customer_field', { groupField: 2 })).rows).toMatchObject([{ ...amounts, field: 'Retail' }]);
    expect((await report('sales_product_field', { groupField: 2 })).rows).toMatchObject([{ ...amounts, field: 'Local' }]);
    expect((await report('sales_product_field', { groupField: 2, masterFields: [[], ['Retail'], [], []] })).rows).toEqual([]);
    expect((await report('sales_product_field')).rows).toMatchObject([{ ...amounts, field: null }]);
    expect((await request('sales/credits', {
      invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ productId: line.productId, qty: 1 }],
    })).status).toBe(201);
    expect((await report('sales_customer_field', { groupField: 2 })).rows).toMatchObject([{ field: 'Retail', total: 0 }]);
    expect((await report('sales_customer_field', { groupField: 2, excludeZero: true })).rows).toEqual([]);
  });
});
