import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, inventoryCostLayers, journalLines, withTenantTx } from '@tezaccount/db';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { goodsReceiptFixture, receivedBill } from './goods-receipt.fixture.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const reason = 'Damaged on arrival';

describe.skipIf(!process.env.RUN_PG_TESTS)('Supplier Credit source', () => {
  it('relieves each receiving unit for a mixed Supplier Credit', async () => {
    const { request, orgId, line, supplierId } = await shop();
    const added = await request('masters/business-units', { code: 'B', name: 'Unit B', priorityRank: 2 });
    const { businessUnit } = await added.json() as { businessUnit: { id: string } };
    const purchase = await request('purchases/bills', {
      supplierId, billDate: today, lines: [
        { productId: line.productId, qty: 1, unitCostMajor: '100' },
        { productId: line.productId, qty: 2, unitCostMajor: '100', businessUnitId: businessUnit.id },
      ],
    });
    const { bill } = await purchase.json() as { bill: { id: string } };
    const result = await request('purchases/credits', {
      supplierId, productId: line.productId, creditDate: today, qty: 3, billId: bill.id, reason,
    });

    expect(result.status, await result.clone().text()).toBe(201);
    const stock = await withTenantTx(db, orgId, tx => tx.select({
      unit: journalLines.businessUnitId, credit: journalLines.creditBaseMinor,
    }).from(journalLines).innerJoin(accounts, eq(journalLines.accountId, accounts.id))
      .where(eq(accounts.code, NOMINAL_CODES.STOCK)));

    expect(stock.filter(row => row.unit === businessUnit.id).reduce((sum, row) => sum + row.credit, 0n)).toBe(20000n);
    await assertTenantInvariants(db, orgId);
  });

  it('never grants a fractional unit from an unrelated large Stock Lot', async () => {
    const { request, orgId, line, supplierId } = await shop();
    const [original] = await withTenantTx(db, orgId, tx => tx.select().from(inventoryCostLayers));
    const purchase = await request('purchases/bills', {
      supplierId, billDate: today, lines: [{ productId: line.productId, qty: 300000000000.0004, unitCostMinor: '10000' }],
    });

    expect(purchase.status, await purchase.clone().text()).toBe(201);
    const { bill } = await purchase.json() as { bill: { id: string } };
    const read = () => withTenantTx(db, orgId, tx => tx.select().from(inventoryCostLayers)
      .where(eq(inventoryCostLayers.sourceId, bill.id)));
    const [other] = await read();
    const post = (billId?: string | null) => request('purchases/credits', {
      supplierId, productId: line.productId, creditDate: today, qty: 0.0001, billId, lotId: other?.lotId, reason,
    });

    expect(other?.qtyInBase).toBe('300000000000.0004');
    expect((await post(original?.sourceId)).status).toBe(400);
    expect(other?.remainingCostMinor).toBe(3000000000000004n);
    expect((await post(bill.id)).status).toBe(201);
    expect((await read())[0]).toMatchObject({ qtyRemainingBase: '300000000000.0003', remainingCostMinor: 3000000000000003n });
  });

  it('returns the billed Stock Lot even when the same Supplier has older, cheaper units', async () => {
    const { request, supplierId, line, orgId } = await shop();
    const { productId } = line;
    const response = await request('purchases/bills', {
      supplierId, billDate: today, lines: [{ productId, qty: 2, unitCostMajor: '300' }],
    });
    const { bill } = await response.json() as { bill: { id: string } };
    const [original] = await withTenantTx(db, orgId, tx => tx.select().from(inventoryCostLayers)
      .where(eq(inventoryCostLayers.unitCostMinor, 20000n)));
    const post = (qty: number, lotId?: string | null) => request('purchases/credits', {
      supplierId, billId: bill.id, creditDate: today, productId, reason, qty, lotId,
    });

    expect(original?.lotId).toBeTruthy();
    expect((await post(1, original?.lotId)).status).toBe(400);
    expect((await post(3)).status).toBe(400);
    const result = await post(1);

    expect(result.status, await result.clone().text()).toBe(201);
    expect(await result.json()).toMatchObject({ credit: { totalMinor: '30000' } });
    await assertTenantInvariants(db, orgId);
  });

  it('caps repeated returns at the quantity matched to each Supplier Bill', async () => {
    const f = await goodsReceiptFixture();
    const matched = await receivedBill(await f.post('goods-receipts', f.receive(10)), f, 3);
    const response = await f.post('bills', matched);
    const { bill } = await response.json() as { bill: { id: string } };
    const post = (qty: number) => f.post('credits', {
      supplierId: f.supplierId, billId: bill.id, productId: f.productId, creditDate: f.date, qty, reason,
    });

    expect((await post(1)).status).toBe(201);
    expect((await post(3)).status).toBe(400);
    expect((await post(2)).status).toBe(201);
    await assertTenantInvariants(f.db, f.organizationId);
  });

  it('does not automatically credit freight to the goods Supplier or reverse tax on it', async () => {
    const { request, orgId, supplierId, line } = await shop();
    const [layer] = await withTenantTx(db, orgId, tx => tx.select().from(inventoryCostLayers));

    if (!layer) {
      throw new Error('Missing purchase layer');
    }

    const freight = await request('manufacturing/landed-costs', {
      date: today, reference: 'Freight', totalChargesMajor: '200', targetCostLayerIds: [layer.id],
      allocationMethod: 'exact', exactChargesByLayerMajor: { [layer.id]: '200' },
    });

    expect(freight.status).toBe(201);

    for (const billId of [layer.sourceId, undefined]) {
      const result = await request('purchases/credits', {
        supplierId, productId: line.productId, creditDate: today, qty: 12, billId, reason, taxRatePct: 17,
      });

      expect(result.status).toBe(409);
    }

    const [unchanged] = await withTenantTx(db, orgId, tx => tx.select().from(inventoryCostLayers));

    expect(unchanged?.remainingCostMinor).toBe(260000n);
    await assertTenantInvariants(db, orgId);
  });
});
