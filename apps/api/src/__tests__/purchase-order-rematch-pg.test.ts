import { describe, expect, it } from 'vitest';
import { purchaseOrders, withTenantTx } from '@tezaccount/db';
import { goodsReceiptFixture, receivedBill } from './goods-receipt.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Purchase Order rematching', () => {
  it('reopens unbilled receipts above the ordered quantity without authorizing further intake', async () => {
    const f = await goodsReceiptFixture(10, '100');
    const receipt = await receivedBill(await f.post('goods-receipts', f.receive(2)), f, 2);
    const first = await f.post('bills', receipt);

    expect(first.status, await first.clone().text()).toBe(201);
    const { bill } = await first.json() as { bill: { id: string } };
    const direct = {
      sourcePoId: f.sourcePoId, supplierId: f.supplierId, billDate: f.date,
      lines: [{ productId: f.productId, qty: 10, unitCostMajor: '1' }],
    };

    expect((await f.post('bills', direct)).status).toBe(400);
    expect((await f.post('bills', { ...direct, allowOverbilling: true })).status).toBe(201);
    await f.balances(10, 12, 12, 1200n, 0n, 1200n);
    const voided = await f.post(`bills/${bill.id}/void`, { voidDate: f.date, reason: 'Correct invoice' });

    expect(voided.status, await voided.clone().text()).toBe(200);
    const status = async () => {
      const [order] = await withTenantTx(f.db, f.organizationId, tx => tx.select().from(purchaseOrders));

      return order?.status;
    };

    expect(await status()).toBe('partially_fulfilled');
    await f.balances(10, 12, 10, 1200n, 200n, 1000n);
    expect((await f.post('goods-receipts', f.receive(1, 12))).status).toBe(400);
    const notes = await f.app.request(`/api/purchases/orders/${f.sourcePoId}/goods-receipts`);

    expect(await notes.json()).toMatchObject({ notes: [{ allowed: expect.arrayContaining(['BILL']), lines: [{ qtyOpen: 2 }] }] });
    const rematch = (expectedBilled: number) => f.post('bills', {
      ...receipt, lines: [{ ...receipt.lines[0], qty: 1, expectedBilled }],
    });

    expect((await rematch(0)).status).toBe(201);
    expect(await status()).toBe('partially_fulfilled');
    await f.balances(10, 12, 11, 1200n, 100n, 1100n);
    expect((await rematch(0)).status).toBe(409);
    expect((await rematch(1)).status).toBe(201);
    expect(await status()).toBe('fulfilled');
    await f.balances(10, 12, 12, 1200n, 0n, 1200n);
  });
});
