import { describe, expect, it } from 'vitest';
import { addDaysIso } from '@tezaccount/accounting-core';
import { inventoryCostLayers, landedCosts, withTenantTx } from '@tezaccount/db';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

async function shipment() {
  const f = await shop();
  const { orgId, request, line } = f;
  const layers = () => withTenantTx(db, orgId, tx => tx.select().from(inventoryCostLayers));
  const [source] = await layers();
  const side = await request('inventory/warehouses', { code: 'S2', name: 'Warehouse Two' });
  const { warehouse } = await side.json() as { warehouse: { id: string } };

  if (!source) {
    throw new Error('Missing source layer');
  }

  const transfer = (qty: number) => request('inventory/transfers', {
    productId: line.productId, qty, fromWarehouseId: source.warehouseId, toWarehouseId: warehouse.id, transferDate: today,
  });
  const allocate = (targetCostLayerIds: string[], date = today) => request('manufacturing/landed-costs', {
    targetCostLayerIds, date, reference: 'Freight', totalChargesMajor: '120.00',
  });
  const eligible = async () => {
    const overview = await request('manufacturing/overview');
    const { eligibleCostLayers } = await overview.json() as { eligibleCostLayers: Array<{ id: string }> };

    return eligibleCostLayers.map(l => l.id);
  };

  return { ...f, layers, source, transfer, allocate, eligible };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Landed Costs after movements', () => {
  it.each([4, 12])('keeps %i transferred units out of COGS and allows freight on arrival', async qty => {
    const f = await shipment();

    expect((await f.transfer(qty)).status).toBe(201);
    const destination = (await f.layers()).find(l => l.sourceType === 'TRF');

    if (!destination) {
      throw new Error('Missing destination layer');
    }

    expect(await f.eligible()).toEqual([destination.id]);
    expect((await f.allocate([f.source.id])).status).toBe(409);
    expect((await f.allocate([destination.id, f.source.id])).status).toBe(409);
    expect((await f.allocate([destination.id], f.past)).status).toBe(400);
    expect(await withTenantTx(db, f.orgId, tx => tx.select().from(landedCosts))).toHaveLength(0);
    const posted = await f.allocate([destination.id]);

    expect(await posted.json()).toMatchObject({ landedCost: { capitalized: 120, cogsCatchup: 0 } });
    const after = await f.layers();

    expect(after.find(l => l.id === f.source.id)?.remainingCostMinor).toBe(BigInt(12 - qty) * 20000n);
    expect(after.find(l => l.id === destination.id)?.remainingCostMinor).toBe(BigInt(qty) * 20000n + 12000n);
    await assertTenantInvariants(db, f.orgId);
  });

  it('serializes transfer and freight without charging COGS', async () => {
    const f = await shipment();
    const [moved, posted] = await Promise.all([f.transfer(12), f.allocate([f.source.id])]);

    expect(moved.status, await moved.clone().text()).toBe(201);
    expect([201, 409]).toContain(posted.status);
    const freight = await withTenantTx(db, f.orgId, tx => tx.select().from(landedCosts));

    expect(freight.map(l => l.cogsCatchupMinor)).toEqual(posted.ok ? [0n] : []);
    expect((await f.layers()).find(l => l.sourceType === 'TRF')?.remainingCostMinor).toBe(posted.ok ? 252000n : 240000n);
    await assertTenantInvariants(db, f.orgId);
  });

  it('rejects charges before receipt or a later sale and allows catch-up on the sale date', async () => {
    const f = await shipment();
    const targets = [f.source.id];

    expect((await f.allocate(targets, addDaysIso(f.past, -1))).status).toBe(400);
    expect((await f.request('sales/invoices', {
      customerId: f.customerId, invoiceDate: today, lines: [{ ...f.line, qty: 5 }],
    })).status).toBe(201);
    expect((await f.allocate(targets, f.past)).status).toBe(409);
    expect(await f.eligible()).toEqual(targets);
    expect(await (await f.allocate(targets)).json()).toMatchObject({ landedCost: { capitalized: 70, cogsCatchup: 50 } });
    await assertTenantInvariants(db, f.orgId);
  });

  it('waits for a later sale reversal before capitalizing freight on restored stock', async () => {
    const f = await shipment();
    const sale = await f.request('sales/invoices', {
      customerId: f.customerId, invoiceDate: f.past, lines: [f.line],
    });
    const { invoiceId } = await sale.json() as { invoiceId: string };
    const undo = await f.request(`sales/invoices/${invoiceId}/void`, { voidDate: today, reason: 'Correct order' });

    expect(undo.status, await undo.clone().text()).toBe(200);
    expect((await f.allocate([f.source.id], f.past)).status).toBe(409);
    expect(await (await f.allocate([f.source.id])).json()).toMatchObject({ landedCost: { capitalized: 120, cogsCatchup: 0 } });
    await assertTenantInvariants(db, f.orgId);
  });

  it('does not treat returns to the Supplier as sales', async () => {
    const f = await shipment();
    const credit = await f.request('purchases/credits', {
      supplierId: f.supplierId, productId: f.line.productId, qty: 2, creditDate: today, reason: 'Damaged shipment',
    });

    expect(credit.status, await credit.clone().text()).toBe(201);
    expect(await f.eligible()).toEqual([]);
    expect((await f.allocate([f.source.id])).status).toBe(409);
    await assertTenantInvariants(db, f.orgId);
  });
});
