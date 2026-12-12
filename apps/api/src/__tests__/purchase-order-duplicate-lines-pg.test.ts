import { asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { purchaseBillAllocations, purchaseOrderLines, withTenantTx } from '@tezaccount/db';
import { goodsReceiptFixture } from './goods-receipt.fixture.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Direct billing across matching Purchase Order lines', () => {
  it.each([
    { occupied: 1, split: ['0.0000', '1.0000'] },
    { occupied: 0.6251, split: ['0.3749', '0.6251'] },
  ])('allocates around $occupied reserved units until the void date', async ({ occupied, split }) => {
    const { post, db, organizationId, supplierId, productId } = await goodsReceiptFixture();
    const line = { productId, qty: 1, unitCostMajor: '100' };
    const order = await post('orders', { supplierId, orderDate: '2026-06-01', lines: [line, line] });
    const { purchaseOrder } = await order.json() as { purchaseOrder: { id: string } };
    const sourcePoId = purchaseOrder.id;
    const lines = () => withTenantTx(db, organizationId, tx => tx.select().from(purchaseOrderLines)
      .where(eq(purchaseOrderLines.purchaseOrderId, sourcePoId)).orderBy(asc(purchaseOrderLines.id)));
    const bill = (billDate: string, qty: number) => post('bills', {
      supplierId, sourcePoId, billDate, lines: [{ ...line, qty }],
    });
    const first = await bill('2026-06-02', occupied);

    expect(first.status, await first.clone().text()).toBe(201);
    const { bill: original } = await first.json() as { bill: { id: string } };
    const voidDate = '2026-06-10';

    expect((await post(`bills/${original.id}/void`, { voidDate, reason: 'Incorrect bill' })).status).toBe(200);
    const next = await bill('2026-06-05', 1);

    expect(next.status, await next.clone().text()).toBe(201);
    const { bill: replacement } = await next.json() as { bill: { id: string } };
    const rows = await lines();
    const allocations = await withTenantTx(db, organizationId, tx => tx.select().from(purchaseBillAllocations)
      .where(eq(purchaseBillAllocations.billId, replacement.id)).orderBy(asc(purchaseBillAllocations.orderLineId)));

    expect(rows.map(row => row.qtyReceivedBase)).toEqual(split);
    expect(rows.map(row => row.qtyBilledBase)).toEqual(split);
    expect(allocations.map(a => [a.orderLineId, a.qtyBase])).toEqual(rows
      .filter(r => r.qtyBilledBase !== '0.0000').map(r => [r.id, r.qtyBilledBase]));
    expect((await bill('2026-06-09', 1)).status).toBe(409);
    expect((await bill(voidDate, 1)).status).toBe(201);
    expect((await lines()).map(row => row.qtyBilledBase)).toEqual(['1.0000', '1.0000']);
    await assertTenantInvariants(db, organizationId);
  });
});
