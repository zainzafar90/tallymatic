import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { addDaysIso } from '@tezaccount/accounting-core';
import { costLayerConsumptions, fulfillmentNotes, inventoryCostLayers, stockLots, withTenantTx } from '@tezaccount/db';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { reconstructHistoricalLayersTx } from '../modules/reports/historical-stock.helper.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Goods Dispatch Notes', () => {
  async function issue() {
    const { request, orgId, customerId, line, past } = await shop();
    const order = await request('sales/orders', { customerId, docDate: past, lines: [{ ...line, qty: 2 }] });
    const { order: { id } } = await order.json() as { order: { id: string } };
    const path = 'sales/orders/' + id;
    const date = addDaysIso(past, 1);
    const response = await request(path + '/dispatch', { docDate: date, notes: 'By van' });

    expect(response.status, await response.clone().text()).toBe(201);

    const { dispatch } = await response.json() as { dispatch: { id: string } };
    const endpoint = path + '/dispatch/' + dispatch.id + '/void';
    const reversal = { voidDate: today, reason: 'Returned undelivered' };

    return { request, orgId, path, date, endpoint, reversal, noteId: dispatch.id, past };
  }

  it('reconstructs dispatch, invoicing and cancellation on each report date', async () => {
    const { request, date, path, reversal } = await issue();
    const invoiceDate = addDaysIso(date, 1);
    const response = await request(path + '/invoice', { invoiceDate, expectedVersion: 2 });

    expect(response.status, await response.clone().text()).toBe(201);

    const { invoiceId } = await response.json() as { invoiceId: string };
    const run = async (presetName: string, toDate: string, filters = {}) => {
      const report = await request('reports/run', { engineId: 'fulfillment_notes', presetName, toDate, ...filters });

      expect(report.status, await report.clone().text()).toBe(200);

      return (await report.json() as { report: ReportExecutionResult }).report.rows;
    };
    const beforeVoid = async () => {
      expect(await run('gdn_pending', date, { status: 'dispatched' })).toMatchObject([{ qty: 2, billed: 0, open: 2 }]);
      expect(await run('gdn_pending', invoiceDate)).toEqual([]);
      expect(await run('gdn_products', invoiceDate)).toMatchObject([{ qty: 2, billed: 2, open: 0 }]);
      expect(await run('gdn_detail', invoiceDate, { status: 'invoiced', groupBy: 'product' }))
        .toMatchObject([{ status: 'invoiced', groupTotal: 2 }]);
    };

    await beforeVoid();
    expect((await request('sales/invoices/' + invoiceId + '/void', reversal)).status).toBe(200);
    await beforeVoid();
    expect(await run('gdn_detail', today, { groupBy: 'product' })).toEqual([]);
    expect(await run('gdn_detail', today, { status: 'cancelled' })).toMatchObject([{ status: 'cancelled', open: 0 }]);
    expect(await run('gdn_products', today)).toEqual([]);
  });

  it('reopens the order once, restores the original lot and preserves valuation through the reversal date', async () => {
    const { request, orgId, path, date, endpoint, reversal, noteId, past } = await issue();
    const history = (day: string) => withTenantTx(db, orgId, tx => reconstructHistoricalLayersTx(tx, orgId, day));
    const invoice = { invoiceDate: today, expectedVersion: 2 };
    const key = crypto.randomUUID();

    expect((await request(path + '/invoice', { invoiceDate: past })).status).toBe(409);
    expect((await request(endpoint, { ...reversal, voidDate: past })).status).toBe(400);
    expect((await request(endpoint.replace(noteId, crypto.randomUUID()), reversal)).status).toBe(409);
    expect(await (await request('sales/orders')).json()).toMatchObject({
      orders: [{ version: 2, items: [{ name: 'Display', qty: '2' }] }],
      dispatches: [{ canVoid: true, notes: 'By van' }],
    });
    const responses = await Promise.all([request(endpoint, reversal, key), request(endpoint, reversal, key)]);

    for (const response of responses) {
      expect(response.status, await response.clone().text()).toBe(200);
    }

    expect((await request(endpoint, reversal)).status).toBe(409);
    expect((await request(path + '/invoice', invoice)).status).toBe(409);
    expect(await (await request('sales/orders')).json()).toMatchObject({
      orders: [{ version: 3, status: 'approved', dispatched: '0', actions: { canDispatch: true } }],
      dispatches: [{ canVoid: false, voidDate: today, status: 'cancelled' }],
    });
    expect(await history(past)).toMatchObject([{ qtyAsOf: 12, valuationMinor: 240000n }]);
    expect(await history(date)).toMatchObject([{ qtyAsOf: 10, valuationMinor: 200000n }]);
    expect(await history(today)).toMatchObject([{ qtyAsOf: 12, valuationMinor: 240000n }]);
    expect(await withTenantTx(db, orgId, tx => tx.select().from(stockLots))).toMatchObject([{ qtyRemainingBase: '12.0000' }]);
    await expect(withTenantTx(db, orgId, tx => tx.update(fulfillmentNotes).set({ status: 'dispatched' }))).rejects.toThrow();
    await assertTenantInvariants(db, orgId, 'void dispatch');
    expect((await request(path + '/dispatch', { docDate: date, expectedVersion: 3 })).status).toBe(409);
    expect((await request(path + '/invoice', { invoiceDate: date, expectedVersion: 3 })).status).toBe(409);
    expect((await request(path + '/dispatch', { docDate: today, expectedVersion: 3 })).status).toBe(201);
    expect((await request(endpoint, reversal)).status).toBe(409);
    expect((await request(path + '/invoice', { invoiceDate: today, expectedVersion: 4 })).status).toBe(201);
    await assertTenantInvariants(db, orgId, 'redispatched and invoiced');
  });

  it('serializes void with invoice and refuses inconsistent stock evidence', async () => {
    const { request, orgId, path, endpoint, reversal } = await issue();
    const [note] = await withTenantTx(db, orgId, tx => tx.select().from(fulfillmentNotes));

    if (!note) {
      throw new Error('Missing dispatch');
    }

    const change = (linesJson: unknown) => withTenantTx(db, orgId, tx => tx.update(fulfillmentNotes).set({ linesJson }));
    const invoice = { invoiceDate: today, expectedVersion: 2 };

    await change([]);
    expect((await request(endpoint, reversal)).status).toBe(409);
    expect((await request(path + '/invoice', invoice)).status).toBe(409);
    await change(note.linesJson);
    const responses = await Promise.all([request(path + '/invoice', invoice), request(endpoint, reversal)]);

    expect(responses.filter(response => response.status === 409)).toHaveLength(1);
    expect(responses.filter(response => response.ok)).toHaveLength(1);
    await assertTenantInvariants(db, orgId, 'race between void and invoice');
  });

  it('saves dispatch plans without moving stock and consumes only the matching Sales Order revision', async () => {
    const { request, orgId, customerId, line } = await shop();
    const create = async () => {
      const result = await request('sales/orders', { customerId, docDate: today, lines: [line] });

      return (await result.json() as { order: { id: string; docNumber: string } }).order;
    };
    const order = await create();
    const other = await create();
    const payload = {
      kind: 'dispatch', orderId: order.id, orderNumber: order.docNumber, expectedVersion: 1,
      docDate: today, warehouseId: '', notes: 'Friday delivery',
    };
    const saved = await request('drafts/dispatch', { template: false, name: 'Friday', payload });

    expect(saved.status, await saved.clone().text()).toBe(200);
    const { id, revision } = await saved.json() as { id: string; revision: number };
    const stock = () => withTenantTx(db, orgId, tx => tx.select().from(stockLots));
    const post = (orderId: string) => request('sales/orders/' + orderId + '/dispatch', {
      draft: { id, revision }, docDate: today, expectedVersion: 1, notes: payload.notes,
    });

    expect(await stock()).toMatchObject([{ qtyRemainingBase: '12.0000' }]);
    expect((await post(other.id)).status).toBe(409);
    expect((await request('drafts/dispatch/' + id)).status).toBe(200);
    expect((await post(order.id)).status).toBe(201);
    expect((await post(order.id)).status).toBe(201);
    expect((await request('drafts/dispatch/' + id)).status).toBe(404);
    expect(await stock()).toMatchObject([{ qtyRemainingBase: '11.0000' }]);
    await assertTenantInvariants(db, orgId, 'resumed dispatch');
  });

  it('issues the exact replacement Stock Lot on a Direct Swap and rejects an unavailable lot', async () => {
    const { request, orgId, customerId, line } = await shop();
    const invoice = await request('sales/invoices', { customerId, invoiceDate: today, lines: [line] });
    const { invoiceId } = await invoice.json() as { invoiceId: string };
    const result = await request('sales/returnable-lines?invoiceId=' + invoiceId);
    const { lines } = await result.json() as { lines: { lineId: string }[] };
    const lotCode = 'Replacement';

    const stock = await request('inventory/adjustments', {
      productId: line.productId, date: today, direction: 'in', qty: 1, unitCostMajor: '200', lotCode,
    });

    expect(stock.status, await stock.clone().text()).toBe(201);
    const [lot] = await withTenantTx(db, orgId, tx => tx.select().from(stockLots).where(eq(stockLots.lotCode, lotCode)));
    const swap = {
      customerId, invoiceId, invoiceLineId: lines[0]?.lineId, claimDate: today, qty: 1, resolution: 'direct_swap',
      reason: 'Faulty screen', replacementLotId: lot?.id,
    };

    expect(lot).toBeDefined();
    expect((await request('claims', { ...swap, replacementLotId: crypto.randomUUID() })).status).toBe(400);
    const posted = await request('claims', swap);

    expect(posted.status, await posted.clone().text()).toBe(201);
    const consumed = await withTenantTx(db, orgId, tx => tx.select({ lotId: inventoryCostLayers.lotId })
      .from(costLayerConsumptions).innerJoin(inventoryCostLayers, eq(costLayerConsumptions.costLayerId, inventoryCostLayers.id))
      .where(eq(costLayerConsumptions.consumerType, 'CLM')));

    expect(consumed).toEqual([{ lotId: lot?.id }]);
    await assertTenantInvariants(db, orgId, 'selected replacement');
  });
});
