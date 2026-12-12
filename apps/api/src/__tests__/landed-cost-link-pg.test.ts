import { describe, expect, it } from 'vitest';
import { inventoryCostLayers, journalEntries, landedCosts, lettersOfCredit, withTenantTx } from '@tezaccount/db';
import { goodsReceiptFixture } from './goods-receipt.fixture.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';

type Fixture = Awaited<ReturnType<typeof goodsReceiptFixture>>;

function post(f: Fixture, path: string, data: object, key: string = crypto.randomUUID()) {
  return f.app.request('/api/manufacturing/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(data),
  });
}

async function open(f: Fixture) {
  const response = await post(f, 'lcs', {
    supplierId: f.supplierId, lcNumber: 'LC-TEST', openDate: f.date, maturityDate: f.date,
    currencyCode: 'USD', amountMajor: '100.10', exchangeRate: '278',
  });

  expect(response.status, await response.clone().text()).toBe(201);

  return (await response.json() as { lc: { id: string } }).lc.id;
}

function snapshot(f: Fixture) {
  return withTenantTx(f.db, f.organizationId, async tx => ({
    layers: await tx.select().from(inventoryCostLayers).orderBy(inventoryCostLayers.id),
    entries: await tx.select().from(journalEntries).orderBy(journalEntries.id),
    letters: await tx.select().from(lettersOfCredit),
    costs: await tx.select().from(landedCosts),
  }));
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Landed Costs for a Letter of Credit', () => {
  it('allocates once across two layers and preserves the Letter of Credit without changing its state', async () => {
    const f = await goodsReceiptFixture();
    const bill = await f.post('bills', {
      supplierId: f.supplierId, billDate: f.date, shipmentRef: 'SHIP-1',
      lines: [1, 2].map(qty => ({ productId: f.productId, qty, unitCostMajor: '15.50' })),
    });

    expect(bill.status, await bill.clone().text()).toBe(201);
    const lcId = await open(f);
    const foreign = await open(await goodsReceiptFixture());
    const before = await snapshot(f);
    const [first, second] = before.layers;

    if (!first || !second) {
      throw new Error('Expected two incoming layers');
    }

    const payload = {
      date: f.date, reference: 'Duty', shipmentRef: 'SHIP-1', lcId,
      targetCostLayerIds: [first.id, second.id], allocationMethod: 'exact', totalChargesMajor: '10.03',
      exactChargesByLayerMajor: { [first.id]: '2.01', [second.id]: '8.02' },
    };

    expect((await post(f, 'landed-costs', { ...payload, totalChargesMajor: '10.04' })).status).toBe(400);
    expect((await post(f, 'landed-costs', { ...payload, lcId: foreign })).status).toBe(400);
    expect(await snapshot(f)).toEqual(before);
    const response = await post(f, 'landed-costs', payload, 'allocate');

    expect(response.status, await response.clone().text()).toBe(201);
    expect(await (await post(f, 'landed-costs', payload, 'allocate')).json()).toMatchObject({ replayed: true });
    const after = await snapshot(f);

    expect(after.entries).toHaveLength(before.entries.length + 1);
    expect(after.letters).toEqual(before.letters);
    expect(after.costs).toMatchObject([{
      lcId, totalChargesMinor: 1003n, allocationsJson: [
        { layerId: first.id, allocatedTotalMinor: '201' },
        { layerId: second.id, allocatedTotalMinor: '802' },
      ],
    }]);
    expect(await (await f.app.request('/api/manufacturing/overview')).json()).toMatchObject({
      landedCosts: [{ lcId, lcNumber: 'LC-TEST', shipmentRef: 'SHIP-1', layerCount: 2 }],
    });
    await assertTenantInvariants(f.db, f.organizationId);
  });
});
