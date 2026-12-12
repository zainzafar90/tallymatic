import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { fulfillmentNotes, goodsReceiptLines, products, purchaseBillAllocations, stockLots, withTenantTx } from '@tezaccount/db';
import { reconstructHistoricalLayersTx } from '../modules/reports/historical-stock.helper.js';
import { getSupplierBillDetail } from '../modules/purchases/purchase-detail-and-statement.query.js';
import { goodsReceiptFixture, receivedBill } from './goods-receipt.fixture.js';

const reason = 'Correct shipment';

describe.skipIf(!process.env.RUN_PG_TESTS)('Independent Goods Receipt Notes', () => {
  it('orders 10, receives 6, bills 4 once and reverses each event independently', async () => {
    const f = await goodsReceiptFixture();
    const { post, receive, balances, db, organizationId, app } = f;
    const [first, retry] = await Promise.all([post('goods-receipts', receive(6), 'r1'), post('goods-receipts', receive(6), 'r1')]);

    expect(retry.status, await retry.clone().text()).toBe(201);
    expect(await retry.clone().json()).toMatchObject({ replayed: !(await first.clone().json() as { replayed: boolean }).replayed });
    const body = await receivedBill(first, f, 4);
    const receiptId = body.sourceReceiptId;
    const voidReceipt = `goods-receipts/${receiptId}/void`;

    await balances(10, 6, 0, 6006n, 6006n, 0n);
    expect((await post('goods-receipts', receive(5), 'r1')).status).toBe(409);
    expect((await post('goods-receipts', receive(1))).status).toBe(409);
    expect((await post('goods-receipts', receive(5, 6))).status).toBe(400);
    expect((await post('bills', { ...body, lines: [{ ...body.lines[0], unitCostMajor: '13' }] })).status).toBe(409);
    expect((await post('bills', { ...body, lines: [{ ...body.lines[0], qty: 7 }] })).status).toBe(409);
    expect((await post('bills', { ...body, sourceReceiptId: undefined, lines: [{ productId: f.productId, qty: 2 }] })).status).toBe(409);
    const posted = await post('bills', body, 'bill');

    expect(posted.status, await posted.clone().text()).toBe(201);
    const { bill } = await posted.json() as { bill: { id: string; lotsCreated: number; totalMinor: string } };

    expect(bill).toMatchObject({ lotsCreated: 0, totalMinor: '4004' });
    expect(await (await post('bills', body, 'bill')).json()).toMatchObject({ replayed: true, bill });
    expect((await post('bills', body)).status).toBe(409);
    await balances(10, 6, 4, 6006n, 2002n, 4004n);
    const detail = await getSupplierBillDetail(db, organizationId, bill.id);

    expect(detail.lines).toMatchObject([{ qty: 4, productName: 'Filter', lineTotal: 40.04, shelfExpiryDate: '2026-02-01', supplierWarrantyUntil: '2026-03-03' }]);
    const list = await app.request(`/api/purchases/orders/${f.sourcePoId}/goods-receipts`);

    expect(await list.json()).toMatchObject({ notes: [{ id: receiptId, allowed: ['BILL'], lines: [{ qty: 6, qtyBilled: 4, qtyOpen: 2 }] }] });
    expect((await post(voidReceipt, { reason })).status).toBe(409);
    expect((await post(`bills/${bill.id}/void`, { reason, voidDate: '2026-01-03' })).status).toBe(200);
    await balances(10, 6, 0, 6006n, 6006n, 0n);
    expect((await post(voidReceipt, { reason, voidDate: f.date })).status).toBe(409);
    const reversal = { reason, voidDate: '2026-01-04' };

    expect((await post(voidReceipt, reversal, 'void')).status).toBe(200);
    expect(await (await post(voidReceipt, reversal, 'void')).json()).toMatchObject({ replayed: true });
    expect((await post(voidReceipt, reversal)).status).toBe(409);
    expect((await post('bills', body)).status).toBe(409);
    await balances(10, 0, 0, 0n, 0n, 0n);
    const history = (date: string) => withTenantTx(db, organizationId, tx => reconstructHistoricalLayersTx(tx, organizationId, date));

    expect(await history('2026-01-03')).toMatchObject([{ qtyAsOf: 6, valuationMinor: 6006n }]);
    expect(await history('2026-01-04')).toHaveLength(0);
    await expect(withTenantTx(db, organizationId, tx => tx.update(fulfillmentNotes).set({ status: 'received' })
      .where(eq(fulfillmentNotes.id, receiptId)))).rejects.toThrow();
  });

  it('serializes competing receipts and partial bills even when both would fit', async () => {
    const f = await goodsReceiptFixture();
    const { post, receive, balances } = f;
    const receipts = await Promise.all([post('goods-receipts', receive(5)), post('goods-receipts', receive(5))]);

    expect(receipts.map(r => r.status).sort()).toEqual([201, 409]);
    const body = await receivedBill(receipts[0].ok ? receipts[0] : receipts[1], f, 2);
    const bills = await Promise.all([post('bills', body), post('bills', body)]);

    expect(bills.map(r => r.status).sort()).toEqual([201, 409]);
    await balances(10, 5, 2, 5005n, 3003n, 2002n);
    const rest = { ...body, lines: [{ ...body.lines[0], qty: 3, expectedBilled: 2 }] };

    expect((await post('bills', rest)).status).toBe(201);
    const last = await receivedBill(await post('goods-receipts', receive(5, 5)), f, 5);

    expect((await post('bills', last)).status).toBe(201);
    await balances(10, 10, 10, 10010n, 0n, 10010n);
  });

  it('enforces access, serials, tenant isolation and rejects void after consumption', async () => {
    const f = await goodsReceiptFixture();
    const { db, organizationId, post, receive, appFor } = f;
    const restricted = appFor({ purchase_orders: ['view'], cost_visibility: ['view'], supplier_bills: ['add'] });

    expect((await post('goods-receipts', receive(1), 'forbidden', restricted)).status).toBe(403);
    expect((await post('goods-receipts', receive(2, 0, 'F-123'))).status).toBe(400);
    const body = await receivedBill(await post('goods-receipts', receive(1, 0, '  F-123  ')), f, 1);

    expect((await post('bills', body, 'forbidden', restricted)).status).toBe(403);
    expect((await restricted.request(`/api/purchases/orders/${f.sourcePoId}/goods-receipts`)).status).toBe(403);
    expect((await post('bills', { ...body, lines: [{ ...body.lines[0], serialNumber: 'F-124' }] })).status).toBe(409);
    const [lot] = await withTenantTx(db, organizationId, tx => tx.select().from(stockLots));

    expect(lot?.serialNumber).toBe('F-123');
    const other = await goodsReceiptFixture();

    expect((await other.post('goods-receipts', receive(1))).status).toBe(404);
    expect(await withTenantTx(db, other.organizationId, tx => tx.select().from(goodsReceiptLines))).toHaveLength(0);
    expect((await post('credits', { supplierId: f.supplierId, productId: f.productId, creditDate: f.date, qty: 1, reason })).status).toBe(201);
    expect((await post(`goods-receipts/${body.sourceReceiptId}/void`, { reason })).status).toBe(409);
    expect((await post('bills', body)).status).toBe(201);
    expect(await withTenantTx(db, other.organizationId, tx => tx.select().from(purchaseBillAllocations))).toHaveLength(0);
  });

  it('clears a fractional receipt exactly across rounded bill amounts', async () => {
    const f = await goodsReceiptFixture(1, '101');
    const body = await receivedBill(await f.post('goods-receipts', f.receive(1)), f, 0.5);

    expect((await f.post('bills', body)).status).toBe(201);
    await f.balances(1, 1, 0.5, 101n, 50n, 51n);
    expect((await f.post('bills', { ...body, lines: [{ ...body.lines[0], expectedBilled: 0.5 }] })).status).toBe(201);
    await f.balances(1, 1, 1, 101n, 0n, 101n);
  });

  it('requires serials on new stock and rejects duplicate active serials across intake paths', async () => {
    const f = await goodsReceiptFixture();

    await withTenantTx(f.db, f.organizationId, tx => tx.update(products).set({ trackSerials: true }).where(eq(products.id, f.productId)));
    const direct = (serialNumber?: string) => f.post('bills', {
      supplierId: f.supplierId, billDate: f.date, lines: [{ productId: f.productId, qty: 1, serialNumber }],
    });

    expect((await direct()).status).toBe(400);
    expect((await f.post('goods-receipts', f.receive(1))).status).toBe(400);
    expect((await f.post('goods-receipts', f.receive(1, 0, 'F-001'))).status).toBe(201);
    expect((await direct(' f-001 ')).status).toBe(409);
    expect((await direct('F-002')).status).toBe(201);
    expect(await withTenantTx(f.db, f.organizationId, tx => tx.select({ serialNumber: stockLots.serialNumber }).from(stockLots)
      .orderBy(stockLots.serialNumber))).toEqual([{ serialNumber: 'F-001' }, { serialNumber: 'F-002' }]);
  });

  it('allows only one of competing receipt void and matched bill', async () => {
    const f = await goodsReceiptFixture();
    const body = await receivedBill(await f.post('goods-receipts', f.receive(3)), f, 2);
    const [undo, bill] = await Promise.all([
      f.post(`goods-receipts/${body.sourceReceiptId}/void`, { reason }),
      f.post('bills', body),
    ]);

    expect([[200, 409], [409, 201]]).toContainEqual([undo.status, bill.status]);

    if (bill.ok) {
      await f.balances(10, 3, 2, 3003n, 1001n, 2002n);
    } else {
      await f.balances(10, 0, 0, 0n, 0n, 0n);
    }
  });
});
