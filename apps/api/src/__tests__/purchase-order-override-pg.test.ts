import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { addDaysIso } from '@tezaccount/accounting-core';
import { products, purchaseBillAllocations, purchaseOrders, supplierBills, withTenantTx } from '@tezaccount/db';
import { goodsReceiptFixture } from './goods-receipt.fixture.js';

async function orderWithExtraProduct() {
  const f = await goodsReceiptFixture(2, '100');
  const { db, organizationId, supplierId, sourcePoId, date, post } = f;
  const [extra] = await withTenantTx(db, organizationId, tx => tx.insert(products).values({
    organizationId, code: 'P2', name: 'Unordered Part',
  }).returning());

  if (!extra) {
    throw new Error('Missing second Product');
  }

  const ordered = { productId: f.productId, qty: 1, unitCostMinor: '100' };
  const unordered = { ...ordered, productId: extra.id };
  const bill = { supplierId, billDate: date, sourcePoId };
  const voidBill = (id: string) => post(`bills/${id}/void`, { voidDate: date, reason: 'Incorrect shipment' });
  const status = async () => {
    const [order] = await withTenantTx(db, organizationId, tx => tx.select().from(purchaseOrders));

    return order?.status;
  };

  return { ...f, ordered, unordered, bill, voidBill, status };
}

async function postedId(response: Response) {
  expect(response.status, await response.clone().text()).toBe(201);
  const { bill } = await response.json() as { bill: { id: string } };

  return bill.id;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Purchase Order overrides', () => {
  it('reserves earlier bill quantities even when the bill predates line allocations', async () => {
    const f = await orderWithExtraProduct();
    const bill = await postedId(await f.post('bills', { ...f.bill, lines: [f.ordered] }));
    const freed = addDaysIso(f.date, 3);

    /* Simulate the pre-allocation storage format. */
    await withTenantTx(f.db, f.organizationId, tx => tx.delete(purchaseBillAllocations)
      .where(eq(purchaseBillAllocations.billId, bill)));
    const reversal = await f.post('bills/' + bill + '/void', { voidDate: freed, reason: 'Duplicate purchase' });

    expect(reversal.status).toBe(200);
    expect((await f.post('goods-receipts', f.receive(2))).status).toBe(409);
    expect((await f.post('bills', { ...f.bill, lines: [{ ...f.ordered, qty: 2 }] })).status).toBe(409);
    expect((await f.post('bills', { ...f.bill, lines: [f.ordered] })).status).toBe(201);
    expect((await f.post('goods-receipts', { ...f.receive(1, 1), receiptDate: freed })).status).toBe(201);
    await f.balances(2, 2, 1, 200n, 100n, 100n);
  });

  it('requires a matching Product even on a partially fulfilled order', async () => {
    const f = await orderWithExtraProduct();

    await postedId(await f.post('bills', { ...f.bill, lines: [f.ordered] }));
    const denied = await f.post('bills', { ...f.bill, lines: [f.unordered], allowOverbilling: true });

    expect(denied.status).toBe(400);
    expect(await denied.json()).toMatchObject({ code: 'PO_UNORDERED_PRODUCT_REJECTED' });
    expect(await f.status()).toBe('partially_fulfilled');
    await f.balances(2, 1, 1, 100n, 0n, 100n);
  });

  it('voids an existing bill with no allocations after the linked order reopens', async () => {
    const f = await orderWithExtraProduct();
    const ordered = await postedId(await f.post('bills', { ...f.bill, lines: [f.ordered] }));
    const other = await postedId(await f.post('bills', { supplierId: f.supplierId, billDate: f.date, lines: [f.unordered] }));

    /* Recreate an existing unallocated Purchase Order link. */
    await withTenantTx(f.db, f.organizationId, tx => tx.update(supplierBills)
      .set({ sourcePoId: f.sourcePoId }).where(eq(supplierBills.id, other)));
    expect((await f.voidBill(ordered)).status).toBe(200);
    expect(await f.status()).toBe('approved');
    const result = await f.voidBill(other);

    expect(result.status, await result.clone().text()).toBe(200);
    expect(await f.status()).toBe('approved');
    await f.balances(2, 0, 0, 0n, 0n, 0n);
  });

  it('allocates only the ordered Product on an authorized mixed bill', async () => {
    const f = await orderWithExtraProduct();
    const payload = { ...f.bill, lines: [f.unordered, f.ordered] };

    expect((await f.post('bills', payload)).status).toBe(400);
    const id = await postedId(await f.post('bills', { ...payload, allowOverbilling: true }));
    const allocations = await withTenantTx(f.db, f.organizationId, tx => tx.select().from(purchaseBillAllocations)
      .where(eq(purchaseBillAllocations.billId, id)));

    expect(allocations).toMatchObject([{ orderLineId: f.receive(1).lines[0]?.orderLineId, qtyBase: '1.0000' }]);
    expect(await f.status()).toBe('partially_fulfilled');
    expect((await f.voidBill(id)).status).toBe(200);
    expect(await f.status()).toBe('approved');
    await f.balances(2, 0, 0, 0n, 0n, 0n);
  });
});
