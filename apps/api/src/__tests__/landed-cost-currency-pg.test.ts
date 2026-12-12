import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, inventoryCostLayers, landedCosts, organizations, withTenantTx } from '@tezaccount/db';
import { goodsReceiptFixture } from './goods-receipt.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Landed Costs in the Organization base currency', () => {
  it.each([
    { baseCurrency: 'KWD', total: '1.505', minor: 1505n },
    { baseCurrency: 'JPY', total: '155', minor: 155n },
  ])('stores and displays exact $baseCurrency charges', async ({ baseCurrency, total, minor }) => {
    const f = await goodsReceiptFixture(1, '1000');

    await withTenantTx(f.db, f.organizationId, async tx => {
      await tx.update(organizations).set({ baseCurrency }).where(eq(organizations.id, f.organizationId));
      await tx.update(accounts).set({ currencyCode: baseCurrency }).where(eq(accounts.organizationId, f.organizationId));
    });
    const purchase = await f.post('bills', {
      supplierId: f.supplierId, billDate: f.date, lines: [{ productId: f.productId, qty: 1, unitCostMinor: '1000' }],
    });

    expect(purchase.status, await purchase.clone().text()).toBe(201);
    const [layer] = await withTenantTx(f.db, f.organizationId, tx => tx.select().from(inventoryCostLayers));

    if (!layer) {
      throw new Error('Missing purchase layer');
    }

    const response = await f.app.request('/api/manufacturing/landed-costs', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        date: f.date, reference: 'Freight', allocationMethod: 'exact', totalChargesMajor: total,
        targetCostLayerIds: [layer.id], exactChargesByLayerMajor: { [layer.id]: total },
      }),
    });

    expect(response.status, await response.clone().text()).toBe(201);
    const amounts = { totalCharges: Number(total), capitalized: Number(total), cogsCatchup: 0 };

    expect(await response.json()).toMatchObject({ landedCost: amounts });
    expect(await withTenantTx(f.db, f.organizationId, tx => tx.select().from(landedCosts))).toMatchObject([
      { totalChargesMinor: minor, capitalizedMinor: minor },
    ]);
    const overview = await f.app.request('/api/manufacturing/overview');

    expect(await overview.json()).toMatchObject({
      landedCosts: [amounts], summary: { totalLandedCharges: Number(total) }, eligibleCostLayers: [{ landedPerUnit: Number(total) }],
    });
  });
});
