import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { inventoryCostLayers, landedCosts, withTenantTx } from '@tezaccount/db';
import { goodsReceiptFixture } from './goods-receipt.fixture.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';

async function shipment(source: 'bills' | 'goods-receipts') {
  const f = await goodsReceiptFixture(1000, '100');
  const { supplierId, date, productId, db, organizationId } = f;
  const response = source === 'bills'
    ? await f.post(source, { supplierId, billDate: date, lines: [{ productId, qty: 1000, unitCostMajor: '1' }] })
    : await f.post(source, f.receive(1000));

  expect(response.status, await response.clone().text()).toBe(201);
  const [layer] = await withTenantTx(db, organizationId, tx => tx.select().from(inventoryCostLayers));

  if (!layer) {
    throw new Error('Missing purchase layer');
  }

  const voidSource = () => f.post(`${source}/${layer.sourceId}/void`, { voidDate: date, reason: 'Incorrect shipment' });
  const allocate = () => f.app.request('/api/manufacturing/landed-costs', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
    body: JSON.stringify({ supplierId, date, reference: 'Freight', totalChargesMajor: '5', targetCostLayerIds: [layer.id] }),
  });
  const verify = async (allocated: boolean) => {
    await assertTenantInvariants(db, organizationId);
    await withTenantTx(db, organizationId, async tx => {
      expect(await tx.select().from(landedCosts)).toHaveLength(allocated ? 1 : 0);
      expect(await tx.select().from(inventoryCostLayers)).toMatchObject([{
        remainingCostMinor: allocated ? 100500n : 0n, landedCostPerUnitMinor: 0n, qtyRemainingBase: allocated ? '1000.0000' : '0.0000',
      }]);
    });
  };

  return { allocate, voidSource, verify };
}

describe.skipIf(!process.env.RUN_PG_TESTS).each(['bills', 'goods-receipts'] as const)('Landed Costs on %s', source => {
  it('preserves freight smaller than one minor unit per item', async () => {
    const f = await shipment(source);

    expect((await f.allocate()).status).toBe(201);
    await f.verify(true);
    expect((await f.voidSource()).status).toBe(source === 'bills' ? 400 : 409);
    await f.verify(true);
  });

  it('rejects freight after a void, even when all charges would go to COGS', async () => {
    const f = await shipment(source);

    expect((await f.voidSource()).status).toBe(200);
    const response = await f.allocate();

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'VOIDED_COST_LAYER' });
    await f.verify(false);
  });

  it('serializes freight and void on the same layer', async () => {
    const f = await shipment(source);
    const [allocate, undo] = await Promise.all([f.allocate(), f.voidSource()]);

    expect([[201, source === 'bills' ? 400 : 409], [409, 200]]).toContainEqual([allocate.status, undo.status]);
    await f.verify(allocate.ok);
  });
});
