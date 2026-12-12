import { describe, expect, it } from 'vitest';
import { REPORT_ENGINES } from '@tezaccount/shared';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Inventory reports', () => {
  it('exports each stock preset and filters rates, valuation, receipts and adjustments by the Category subtree', async () => {
    const { request, past, line } = await shop();
    const createCategory = async (name: string, parentId?: string) => {
      const result = await request('masters/categories', { name, parentId });

      return ((await result.json()) as { category: { id: string } }).category.id;
    };
    const categoryId = await createCategory('Parts');
    const child = await createCategory('Screens', categoryId);
    const productId = line.productId;
    const update = await request('masters/products/' + productId, { categoryId: child, trackSerials: true }, crypto.randomUUID(), 'PATCH');

    expect(update.status).toBe(200);
    const incoming = { productId, direction: 'in', date: today, qty: 1 };

    expect((await request('inventory/adjustments', incoming)).status).toBe(400);
    expect((await request('inventory/adjustments', { ...incoming, serialNumber: 'SCREEN-1' })).status).toBe(201);
    const box = await request('inventory/uoms', { code: 'BX', name: 'Box' });
    const { uom } = await box.json() as { uom: { id: string } };

    expect((await request('inventory/products/' + productId + '/uoms', { uomId: uom.id, conversionFactor: 8 })).ok).toBe(true);
    const engineId = 'inventory_valuation';
    const report = async (presetName: string, filters: object = {}) => {
      const response = await request('reports/run', { engineId, presetName, categoryId, ...filters });

      expect(response.status, await response.clone().text()).toBe(200);

      return ((await response.json()) as { report: ReportExecutionResult }).report;
    };

    expect((await report('Products List')).rows).toMatchObject([{ sku: 'SKU1', category: 'Screens' }]);
    expect((await report('Product Rates')).rows).toMatchObject([{ salePrice: 1000, purchaseCost: 200 }]);
    expect((await report('Multi-Unit Price List')).rows).toMatchObject([{ unit: 'BX', factor: 8, price: 8000 }]);
    expect((await report('Advanced Stock Quantity')).rows).toMatchObject([{ sellable: 13, quarantine: 0, qty: 13, value: 2600 }]);
    expect((await report('Stock Valuation (By Location)', { toDate: past })).totals.totalValue).toBe(2400);
    expect((await report('Stock Movement', { categoryId: crypto.randomUUID() })).rows).toEqual([]);
    expect((await report('Stock Movement', { productId: crypto.randomUUID() })).rows).toEqual([]);
    expect((await report('Stock Adjustment Detail (By Date)')).rows).toMatchObject([{ date: today, source: 'ADI', qty: 1 }]);
    expect((await report('Inventory Transactions Summary By Product')).rows).toMatchObject([{ incoming: 13, outgoing: 0, qty: 13 }]);
    expect((await report('Product Stock Sales Purchases Summary', { fromDate: today })).rows)
      .toMatchObject([{ opening: 12, other: 1, closing: 13 }]);
    const presets = REPORT_ENGINES.find(e => e.id === engineId)?.presets ?? [];

    expect(presets.length).toBeGreaterThan(15);

    for (const preset of presets) {
      const result = await report(preset.label);
      const csv = await request('reports/export', { engineId, presetName: preset.label, categoryId, format: 'csv' });

      expect(csv.status, preset.label).toBe(200);
      expect((await csv.text()).split('\r\n')[0]).toBe(result.columns.map(c => c.label).join(','));
    }
  }, 30000);

  it('reports both sides of a transfer and the signed quantity by selected Warehouse', async () => {
    const { request, line } = await shop();
    const site = await request('inventory/warehouses', { code: 'W2', name: 'Depot' });
    const { warehouse } = await site.json() as { warehouse: { id: string } };
    const res = await request('inventory/warehouses-overview');
    const { warehouses } = await res.json() as { warehouses: Array<{ id: string; isDefault: boolean }> };
    const from = warehouses.find(w => w.isDefault)?.id;
    const move = await request('inventory/transfers', {
      fromWarehouseId: from, toWarehouseId: warehouse.id, transferDate: today, productId: line.productId, qty: 2.25,
    });

    expect(move.status).toBe(201);
    const report = async (presetName: string, warehouseId?: string) => {
      const data = await request('reports/run', { engineId: 'inventory_valuation', presetName, fromDate: today, warehouseId });

      expect(data.status).toBe(200);

      return ((await data.json()) as { report: ReportExecutionResult }).report;
    };

    expect((await report('Stock Transfer Detail')).rows.map(row => row.qty)).toEqual([-2.25, 2.25]);
    expect((await report('Stock Transfer Summary', from)).rows).toMatchObject([{ outgoing: 2.25, incoming: 0, qty: -2.25 }]);
    expect((await report('Quantity Summary By Transaction', warehouse.id)).rows).toMatchObject([{ source: 'TRF', incoming: 2.25, qty: 2.25 }]);
    expect((await report('Stock Transfer Summary')).totals.netQuantity).toBe(0);
  });
});
