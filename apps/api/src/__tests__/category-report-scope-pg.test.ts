import { eq } from 'drizzle-orm';
import { purchaseOrders, salesOrders, withTenantTx } from '@tezaccount/db';
import { describe, expect, it } from 'vitest';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { db, shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Category selection on document lines', () => {
  it('keeps non-operational orders out of totals and rejects unknown report names', async () => {
    const { request, orgId, line, supplierId } = await shop();
    const result = await request('purchases/orders', {
      supplierId, orderDate: today, lines: [{ productId: line.productId, qty: 1, unitCostMajor: '20' }],
    });

    expect(result.status).toBe(201);

    const { purchaseOrder } = await result.json() as { purchaseOrder: { id: string } };
    const engineId = 'order_pipeline';
    const report = async (presetName: string, status?: string) => {
      const res = await request('reports/run', { engineId, presetName, status });

      expect(res.status).toBe(200);

      return (await res.json() as { report: ReportExecutionResult }).report.rows;
    };

    expect(await report('po_products')).toMatchObject([{ total: 20 }]);
    await withTenantTx(db, orgId, tx => tx.update(purchaseOrders).set({ status: 'voided' }).where(eq(purchaseOrders.id, purchaseOrder.id)));
    expect(await report('po_products')).toEqual([]);
    expect(await report('po_by_supplier')).toEqual([]);
    expect(await report('po_by_date')).toEqual([]);
    expect(await report('po_detail', 'voided')).toMatchObject([{ status: 'voided' }]);
    expect(await report('po_by_status')).toMatchObject([{ status: 'voided' }]);
    expect((await request('reports/run', { engineId, presetName: 'po_renamed' })).status).toBe(400);
    expect((await request('reports/export', { engineId, presetName: 'po_renamed', format: 'csv' })).status).toBe(400);
  });

  it('separates cancelled Sales Orders from operating totals and restricts grouping to line reports', async () => {
    const { request, customerId, line, orgId } = await shop();
    const input = { customerId, docDate: today, lines: [line], docType: 'SO' };
    const result = await request('sales/pipeline', input);
    const { document } = await result.json() as { document: { id: string } };
    const engineId = 'order_pipeline';
    const report = async (presetName: string) => {
      const res = await request('reports/run', { engineId, presetName });

      expect(res.status).toBe(200);

      return (await res.json() as { report: ReportExecutionResult }).report.rows;
    };

    await withTenantTx(db, orgId, tx => tx.update(salesOrders).set({ status: 'cancelled' }).where(eq(salesOrders.id, document.id)));
    expect((await request('sales/pipeline', input)).status).toBe(201);
    expect(await report('so_by_customer')).toMatchObject([{ total: 1000, count: 1 }]);
    expect(await report('so_by_status')).toContainEqual(expect.objectContaining({ status: 'cancelled', open: 0 }));
    const groupBy = 'product';

    expect((await request('reports/run', { engineId, presetName: 'po_rejected', groupBy })).status).toBe(400);
    expect((await request('reports/run', { engineId, presetName: 'po_rejected_detail', groupBy })).status).toBe(200);
  });

  it('intersects Product and Category before computing line quantities, totals, grouping and downloads', async () => {
    const { request, customerId, supplierId, line } = await shop();
    const post = async <T>(path: string, body: object) => {
      const result = await request(path, body);

      expect(result.ok, await result.clone().text()).toBe(true);

      return await result.json() as T;
    };
    const createCategory = (name: string, parentId?: string) =>
      post<{ category: { id: string } }>('masters/categories', { name, parentId });
    const { category: parent } = await createCategory('Parts');
    const { category } = await createCategory('Screens', parent.id);
    const { product } = await post<{ product: { id: string } }>('masters/products', {
      code: 'SCREEN', name: 'Replacement panel', categoryId: category.id, purchaseCostMajor: '4', salePriceMajor: '10.03',
    });
    const categoryId = parent.id;
    const lines = [line, { productId: product.id, qty: 2, unitPriceMajor: '10.03' }];
    const purchases = lines.map(l => ({ productId: l.productId, qty: 6, unitCostMajor: '4' }));

    await post('purchases/bills', { supplierId, billDate: today, lines: purchases });
    const { purchaseOrder } = await post<{ purchaseOrder: { id: string } }>('purchases/orders', {
      supplierId, orderDate: today, lines: purchases,
    });
    await post('sales/invoices', { customerId, invoiceDate: today, lines });

    const order = { customerId, docDate: today, lines };
    const { document } = await post<{ document: { id: string } }>('sales/pipeline', { ...order, docType: 'SO' });

    await post('sales/pipeline', { ...order, docType: 'SQ' });
    await post('sales/orders/' + document.id + '/dispatch', { docDate: today });

    for (const [engineId, presetName, expected] of [
      ['sales_register', 'sales_detail', { total: 20.06, qty: 2 }],
      ['sales_register', 'sales_products', { total: 20.06, qty: 2 }],
      ['purchase_payables', 'bills_products_summary', { amount: 24, qty: 6 }],
      ['order_pipeline', 'po_detail', { ordered: 6, total: 24 }],
      ['order_pipeline', 'so_detail', { ordered: 2, total: 20.06 }],
      ['order_pipeline', 'sq_detail', { ordered: 2, total: 20.06 }],
      ['fulfillment_notes', 'gdn_detail', { qty: 2 }],
    ] as const) {
      const input = { engineId, presetName, categoryId };
      const run = (extra = {}) => post<{ report: ReportExecutionResult }>('reports/run', { ...input, ...extra });

      expect((await run()).report.rows, presetName).toMatchObject([{ code: 'SCREEN', ...expected }]);
      const multi = { categoryId: undefined, categoryIds: [parent.id, category.id], productIds: [line.productId, product.id] };

      expect((await run(multi)).report.rows, presetName).toMatchObject([{ code: 'SCREEN', ...expected }]);
      expect((await run({ ...multi, productIds: [line.productId, crypto.randomUUID()] })).report.rows).toEqual([]);
      expect((await run({ productId: line.productId })).report.rows).toEqual([]);
      expect((await run({ categoryId: crypto.randomUUID() })).report.rows).toEqual([]);
    }

    await post('purchases/bills', {
      sourcePoId: purchaseOrder.id, supplierId, billDate: today, lines: purchases.slice(1),
    });

    const orderLines = async (presetName: string) => {
      const { report } = await post<{ report: ReportExecutionResult }>('reports/run', { engineId: 'order_pipeline', presetName });

      return report.rows;
    };

    expect(await orderLines('po_pending')).toMatchObject([{ code: 'SKU1', open: 6 }]);
    expect(await orderLines('po_closed')).toMatchObject([{ code: 'SCREEN', billed: 6, status: 'partially_fulfilled' }]);

    const multi = { categoryIds: [parent.id, category.id], productIds: [line.productId, product.id] };

    for (const presetName of ['stock_valuation', 'stock_movement']) {
      const input = { engineId: 'inventory_valuation', presetName, ...multi };
      const { report } = await post<{ report: ReportExecutionResult }>('reports/run', input);

      expect(report.rows.length).toBeGreaterThan(0);
      expect(JSON.stringify(report.rows)).toContain('SCREEN');
      expect(JSON.stringify(report.rows)).not.toContain('SKU1');
      const other = await post<{ report: ReportExecutionResult }>('reports/run', { ...input, productIds: [line.productId] });

      expect(other.report.rows).toHaveLength(0);
    }

    const sales = { engineId: 'sales_register', presetName: 'sales_detail', ...multi };
    const file = await request('reports/export', { ...sales, format: 'csv' });
    const text = await file.text();

    expect(file.status).toBe(200);
    expect(text).toContain('20.06');
    expect(text).not.toContain('SKU1');

    for (const invalid of [{ categoryId }, { productId: line.productId }, { productIds: [] }, { presetName: 'sales_by_date' }]) {
      expect((await request('reports/run', { ...sales, ...invalid })).status).toBe(400);
    }

    const base = { engineId: 'sales_register', categoryId };
    const csv = await request('reports/export', { ...base, presetName: 'sales_detail', groupBy: 'party', format: 'csv' });

    expect(csv.status).toBe(200);

    const data = await csv.text();

    expect(data).toContain('SCREEN');
    expect(data).toContain('20.06');
    expect(data).not.toContain('SKU1');
    expect((await request('reports/run', { ...base, presetName: 'sales_by_date' })).status).toBe(400);
  });
});
