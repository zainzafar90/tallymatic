import { describe, expect, it } from 'vitest';
import { addDaysIso } from '@tezaccount/accounting-core';
import { toMinor } from '@tezaccount/shared';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

async function fixture() {
  const context = await shop();
  const { request } = context;

  async function run(presetName: string, filters = {}) {
    const response = await request('reports/run', { engineId: 'sales_register', presetName, ...filters });

    expect(response.status, await response.clone().text()).toBe(200);

    return (await response.json() as { report: ReportExecutionResult }).report;
  }

  async function post<T>(path: string, body: object) {
    const response = await request(path, body);

    expect(response.status, await response.clone().text()).toBe(201);

    return await response.json() as T;
  }

  return { ...context, run, post };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Product sales summaries', () => {
  it('splits posted sales over actual FIFO lots and applies signed partial returns in order, even for credit-only periods', async () => {
    const { customerId, supplierId, line, past, run, post, orgId } = await fixture();
    const { productId } = line;
    const invoiceDate = addDaysIso(past, 2);

    await post('purchases/bills', {
      supplierId, billDate: addDaysIso(past, 1), lines: [{ productId, qty: 3, unitCostMajor: '202.01' }],
    });
    const { invoiceId } = await post<{ invoiceId: string }>('sales/invoices', {
      customerId, invoiceDate, lines: [{ productId, qty: 14, unitPriceMajor: '1000.03', taxRatePct: 17, discountPct: 1 }],
    });
    const credit = (qty: number) => post('sales/credits', {
      invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ productId, qty }],
    });
    const totals = async (filters = {}) => {
      const detail = await run('sales_detail', filters);
      const batch = await run('sales_batches', filters);

      expect(batch.totals.total).toBe(detail.totals.total);

      for (const field of ['tax', 'total', 'discount', 'qty']) {
        const sum = (report: ReportExecutionResult) => report.rows.reduce(
          (total, row) => total + toMinor(String(row[field]), field === 'qty' ? 4 : 2), 0n
        );

        expect(sum(batch), field).toBe(sum(detail));
      }

      return batch.rows;
    };
    const original = await totals();
    const first = original.find(row => row.qty === 12);
    const second = original.find(row => row.qty === 2);

    expect(first?.lot).toBeTruthy();
    expect(second?.lot).toBeTruthy();
    expect(first?.lot).not.toBe(second?.lot);
    await credit(11.75);
    await credit(1.25);

    const filters = { customerIds: [customerId], productId };
    const net = await totals(filters);

    expect(net).toContainEqual(expect.objectContaining({ lot: first?.lot, qty: 0, total: 0, tax: 0 }));
    expect(net).toContainEqual(expect.objectContaining({ lot: second?.lot, qty: 1, soldQty: 2, returnedQty: 1 }));
    expect(await totals({ fromDate: today })).toContainEqual(expect.objectContaining({ lot: first?.lot, qty: -12 }));
    expect(await totals({ docType: 'SI' })).toEqual(original);
    expect(await totals({ toDate: invoiceDate })).toEqual(original);
    expect((await run('sales_products', filters)).rows).toMatchObject([{ code: 'SKU1', qty: 1, soldQty: 14, returnedQty: 13 }]);
    expect((await run('sales_categories')).rows).toMatchObject([{ category: 'Uncategorized', qty: 1 }]);
    expect((await run('sales_customer_history')).rows).toMatchObject([{
      customer: 'Customer One', firstSale: invoiceDate, lastSale: invoiceDate, invoiceCount: 1, qty: 1,
    }]);

    for (const preset of ['sales_products', 'sales_batches', 'sales_categories', 'sales_customer_history']) {
      expect((await run(preset, { productId: crypto.randomUUID() })).rows).toEqual([]);
      expect((await run(preset, { partyId: crypto.randomUUID() })).rows).toEqual([]);
    }

    await credit(1);
    expect(await totals()).toMatchObject([{ qty: 0, total: 0, tax: 0 }, { qty: 0, total: 0, tax: 0 }]);
    await assertTenantInvariants(db, orgId, 'sales by batch');
  });

  it('groups services by Category and keeps unbatched entries in totals', async () => {
    const { post, customerId, run, request } = await fixture();
    const { category } = await post<{ category: { id: string } }>('masters/categories', { name: 'Maintenance' });
    const { product } = await post<{ product: { id: string } }>('masters/products', {
      code: 'CLEAN', name: 'Cleaning', productType: 'service', categoryId: category.id, salePriceMajor: '20.13',
    });

    await post('sales/invoices', {
      customerId, invoiceDate: today, lines: [{ productId: product.id, qty: 2, unitPriceMajor: '20.13' }],
    });
    expect((await run('sales_batches')).rows).toMatchObject([{ lot: 'No confirmed batch', total: 40.26 }]);
    expect((await run('sales_categories')).rows).toMatchObject([{ category: 'Maintenance', total: 40.26 }]);

    const csv = await request('reports/export', {
      engineId: 'sales_register', presetName: 'sales_batches', format: 'csv', locale: 'roman',
    });

    expect(csv.status).toBe(200);
    expect(await csv.text()).toContain('Batch ki tasdeeq nahi');
  });
});
