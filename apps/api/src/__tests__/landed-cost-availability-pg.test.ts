import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { accounts, inventoryCostLayers, journalLines, withTenantTx } from '@tezaccount/db';
import { landedCostLayersTx } from '../modules/inventory/landed-cost-availability.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Stock issue after Landed Cost allocation', () => {
  it('posts all 9999 minor units of freight on 10000 units across two issues', async () => {
    const { request, orgId, line, supplierId, customerId } = await shop();
    const purchase = await request('purchases/bills', {
      supplierId, billDate: today, lines: [{ productId: line.productId, qty: 10000, unitCostMinor: '120' }],
    });
    const { bill } = await purchase.json() as { bill: { id: string } };
    const layer = () => withTenantTx(db, orgId, tx => tx.select().from(inventoryCostLayers)
      .where(eq(inventoryCostLayers.sourceId, bill.id)));
    const [received] = await layer();

    if (!received?.lotId) {
      throw new Error('Missing purchase lot');
    }

    const charge = await request('manufacturing/landed-costs', {
      date: today, reference: 'Freight', totalChargesMajor: '99.99', targetCostLayerIds: [received.id],
      allocationMethod: 'by_qty',
    });

    expect(charge.status).toBe(201);
    expect((await layer())[0]).toMatchObject({ landedCostPerUnitMinor: 0n, remainingCostMinor: 1209999n });
    const sell = (qty: number) => request('sales/invoices', {
      customerId, invoiceDate: today, lines: [{ ...line, lotId: received.lotId, qty, unitPriceMajor: '2' }],
    });

    expect((await sell(5000)).status).toBe(201);
    expect((await layer())[0]?.remainingCostMinor).toBe(605000n);
    expect((await sell(5000)).status).toBe(201);
    expect((await layer())[0]).toMatchObject({ qtyRemainingBase: '0.0000', remainingCostMinor: 0n });
    const cogs = await withTenantTx(db, orgId, tx => tx.select({ amount: journalLines.debitBaseMinor })
      .from(journalLines).innerJoin(accounts, eq(journalLines.accountId, accounts.id))
      .where(eq(accounts.code, NOMINAL_CODES.COGS)));

    expect(cogs.map(row => row.amount).sort()).toEqual([604999n, 605000n]);
    await assertTenantInvariants(db, orgId);
  });

  it('skips only positively charged layers before freight, even when the per-unit addition is zero', async () => {
    const f = await shop();
    const { request, line, past, orgId, customerId, supplierId } = f;
    const layers = () => withTenantTx(db, orgId, tx => tx.select().from(inventoryCostLayers));
    const [source] = await layers();
    const extra = await request('purchases/bills', {
      supplierId, billDate: past, lines: [{ productId: line.productId, qty: 1, unitCostMajor: '300' }],
    });

    expect(extra.status).toBe(201);
    const other = (await layers()).find(l => l.id !== source?.id);

    if (!source?.lotId || !other?.lotId) {
      throw new Error('Missing purchase lots');
    }

    const post = await request('manufacturing/landed-costs', {
      date: today, reference: 'Freight', totalChargesMajor: '0.05', targetCostLayerIds: [source.id, other.id],
      allocationMethod: 'exact', exactChargesByLayerMajor: { [source.id]: '0.05', [other.id]: '0' },
    });

    expect(post.status, await post.clone().text()).toBe(201);
    const charged = (date?: string) => withTenantTx(db, orgId, tx => landedCostLayersTx(tx, [source.id, other.id], date));

    expect(await charged()).toEqual(new Set([source.id]));
    expect(await charged(past)).toEqual(new Set([source.id]));
    expect(await charged(today)).toEqual(new Set());
    const sale = (invoiceDate: string, lotId?: string) => request('sales/invoices', {
      customerId, invoiceDate, lines: [{ ...line, lotId }],
    });

    expect((await sale(past, source.lotId)).status).toBe(400);
    expect((await sale(past)).status).toBe(201);
    expect((await layers()).find(l => l.id === other.id)?.remainingCostMinor).toBe(0n);
    expect((await sale(past)).status).toBe(400);
    expect((await sale(today, source.lotId)).status).toBe(201);
    await assertTenantInvariants(db, orgId);
  });
});
