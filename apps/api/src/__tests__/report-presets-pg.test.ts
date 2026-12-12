import { describe, expect, it } from 'vitest';
import { REPORT_ENGINES, resolveReportVariant } from '@tezaccount/shared';
import { executeReportEngine } from '../modules/reports/report-runner.service.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { goodsReceiptFixture, receivedBill } from './goods-receipt.fixture.js';
import { shop } from './workflow-shop.fixture.js';

const expanded = ['party_statements', 'sales_register', 'receivables_aging', 'purchase_payables', 'order_pipeline', 'fulfillment_notes', 'cash_bank_reconciliation'];

describe.skipIf(!process.env.RUN_PG_TESTS)('Report preset execution', () => {
  it('resolves every expanded preset, executes SQL and exports its own headers', async () => {
    const { request } = await shop();

    for (const engine of REPORT_ENGINES.filter(e => expanded.includes(e.id))) {
      for (const preset of engine.presets) {
        const input = { engineId: engine.id, presetName: preset.label };
        const res = await request('reports/run', input);

        expect(res.status, preset.variant + ' ' + await res.clone().text()).toBe(200);
        const { report } = await res.json() as { report: ReportExecutionResult };

        expect(resolveReportVariant(report.engineId, report.presetName)).toBe(preset.variant);
        expect(report.columns.length).toBeGreaterThan(0);

        const csv = await request('reports/export', { ...input, format: 'csv' });

        expect(csv.status, preset.variant).toBe(200);
        expect((await csv.text()).split('\r\n')[0]).toBe(report.columns.map(c => c.label).join(','));
      }
    }
  }, 30000);

  it('separates outstanding quantity from received but unbilled stock, including reversals and restricted access', async () => {
    const f = await goodsReceiptFixture();
    const { organizationId, db, supplierId, productId } = f;
    const input = { organizationId, actorRole: 'owner', basis: 'accrual', dataset: 'sales' } as const;
    const order = { engineId: 'order_pipeline', presetName: 'po_pending' };
    const receipt = { engineId: 'fulfillment_notes', presetName: 'grn_pending_products' };
    const run = (params: typeof order, filters = {}) => executeReportEngine(db, { ...input, ...params, ...filters });
    const body = await receivedBill(await f.post('goods-receipts', f.receive(6)), f, 4);
    const posted = await f.post('bills', body);

    expect(posted.status, await posted.clone().text()).toBe(201);

    const { bill } = await posted.json() as { bill: { id: string } };

    expect((await run({ ...receipt, presetName: 'grn_by_date' })).rows).toMatchObject([{ source: expect.any(String), qty: 6, open: 2 }]);
    const billItems = { engineId: 'purchase_payables', presetName: 'bills_products_summary' };

    expect((await run(billItems)).rows).toMatchObject([{ qty: 4, amount: 40.04 }]);
    expect((await run(order)).rows).toMatchObject([{ ordered: 10, fulfilled: 6, billed: 4, open: 4, unbilled: 2, total: 100.1 }]);
    expect((await run(receipt, { productId, partyId: supplierId, fromDate: f.date, toDate: f.date })).rows)
      .toMatchObject([{ product: 'Filter', qty: 6, billed: 4, open: 2 }]);
    expect((await run({ ...order, presetName: 'po_by_supplier' })).rows).toMatchObject([{ party: 'Parts Supplier', count: 1, total: 100.1 }]);

    for (const report of [order, receipt]) {
      for (const filter of [{ partyId: crypto.randomUUID() }, { productId: crypto.randomUUID() }, { categoryId: crypto.randomUUID() }, { fromDate: '2026-01-03' }]) {
        expect((await run(report, filter)).rows).toEqual([]);
      }
    }

    await expect(run({ ...order, presetName: 'po_by_supplier' }, { hideCostAndMargin: true })).rejects.toThrow(/Cost and margin/);
    expect((await f.post('bills/' + bill.id + '/void', { reason: 'Correction', voidDate: '2026-01-03' })).status).toBe(200);
    expect((await run(billItems)).rows).toEqual([]);
    expect((await run(receipt)).rows).toMatchObject([{ qty: 6, billed: 0, open: 6 }]);
    expect((await f.post('goods-receipts/' + body.sourceReceiptId + '/void', { reason: 'Correction', voidDate: '2026-01-04' })).status).toBe(200);
    expect((await run(receipt)).rows).toEqual([]);
    expect((await run(receipt, { toDate: f.date, status: 'received' })).rows).toMatchObject([{ qty: 6, billed: 4, open: 2 }]);
    expect((await run(receipt, { toDate: '2026-01-03' })).rows).toMatchObject([{ qty: 6, billed: 0, open: 6 }]);

    const detail = { ...receipt, presetName: 'grn_detail' };

    expect((await run(detail, { toDate: '2026-01-04', groupBy: 'product' })).rows).toEqual([]);
    expect((await run(detail, { status: 'voided' })).rows).toMatchObject([{ status: 'voided', open: 0 }]);
  });
});
