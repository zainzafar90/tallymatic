import { describe, expect, it } from 'vitest';
import { addDaysIso } from '@tezaccount/accounting-core';
import { supplierBills, withTenantTx } from '@tezaccount/db';
import { goodsReceiptFixture, receivedBill } from './goods-receipt.fixture.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const reason = 'Incorrect source document';

async function restoredSale() {
  const f = await shop();
  const sell = (invoiceDate: string, qty: number) => f.request('sales/invoices', {
    customerId: f.customerId, invoiceDate, lines: [{ ...f.line, qty }],
  });
  const issued = await sell(addDaysIso(f.past, 1), 9);

  expect(issued.status).toBe(201);
  const { invoiceId } = await issued.json() as { invoiceId: string };

  expect((await f.request('sales/invoices/' + invoiceId + '/void', { voidDate: today, reason })).status).toBe(200);

  return { ...f, sell };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Restoration dates', () => {
  it('reserves only quantities needed through the Sale reversal', async () => {
    const f = await restoredSale();
    const during = addDaysIso(f.past, 2);

    expect((await f.sell(during, 4)).status).toBe(400);
    expect((await f.sell(f.past, 4)).status).toBe(400);
    expect((await f.sell(during, 3)).status).toBe(201);
    expect((await f.sell(today, 9)).status).toBe(201);
    await assertTenantInvariants(db, f.orgId);
  });

  it('requires returned Stock before reversing its Supplier Bill', async () => {
    const f = await restoredSale();
    const [bill] = await withTenantTx(db, f.orgId, tx => tx.select().from(supplierBills));
    const reverse = (voidDate: string) => f.request('purchases/bills/' + bill?.id + '/void', { reason, voidDate });

    expect((await reverse(addDaysIso(f.past, 2))).status).toBe(409);
    expect((await reverse(today)).status).toBe(200);
    await assertTenantInvariants(db, f.orgId);
  });

  it('requires returned Stock before reversing its Goods Receipt Note', async () => {
    const f = await goodsReceiptFixture();
    const receipt = await receivedBill(await f.post('goods-receipts', f.receive(6)), f, 6);
    const post = (path: string, payload: object) => f.app.request('/api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(payload),
    });
    const res = await post('masters/customers', { accountNumber: 'CUS1', businessName: 'Customer One', termDays: 30 });
    const { customer } = await res.json() as { customer: { id: string } };
    const si = await post('sales/invoices', {
      customerId: customer.id, invoiceDate: f.date, lines: [{ productId: f.productId, qty: 3, unitPriceMajor: '20' }],
    });

    expect(si.status, await si.clone().text()).toBe(201);
    const { invoiceId } = await si.json() as { invoiceId: string };
    const restored = addDaysIso(f.date, 2);

    expect((await post('sales/invoices/' + invoiceId + '/void', { voidDate: restored, reason })).status).toBe(200);
    const reverse = (voidDate: string) => f.post('goods-receipts/' + receipt.sourceReceiptId + '/void', { reason, voidDate });

    expect((await reverse(addDaysIso(f.date, 1))).status).toBe(409);
    expect((await reverse(restored)).status).toBe(200);
    await f.balances(10, 0, 0, 0n, 0n, 0n);
  });

  it.each(['GRN', 'VI'])('only frees Order quantity on the %s reversal date', async kind => {
    const f = await goodsReceiptFixture();
    const { sourcePoId, supplierId, productId } = f;
    const bill = (billDate: string, qty: number) => f.post('bills', {
      sourcePoId, supplierId, billDate, lines: [{ productId, qty, unitCostMinor: '1001' }],
    });
    const freed = addDaysIso(f.date, 2);
    let path: string;

    if (kind === 'GRN') {
      const receipt = await receivedBill(await f.post('goods-receipts', f.receive(8)), f, 8);

      path = 'goods-receipts/' + receipt.sourceReceiptId;
    } else {
      const response = await bill(f.date, 8);

      expect(response.status).toBe(201);
      const body = await response.json() as { bill: { id: string } };

      path = 'bills/' + body.bill.id;
    }

    expect((await f.post(path + '/void', { voidDate: freed, reason })).status).toBe(200);
    expect((await bill(f.date, 3)).status).toBe(409);
    expect((await f.post('goods-receipts', f.receive(3))).status).toBe(409);
    expect((await f.post('goods-receipts', f.receive(2))).status).toBe(201);
    expect((await f.post('goods-receipts', { ...f.receive(8, 2), receiptDate: freed })).status).toBe(201);
    await f.balances(10, 10, 0, 10010n, 10010n, 0n);
  });
});
