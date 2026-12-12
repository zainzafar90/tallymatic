import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { fulfillmentNotes, journalEntries, purchaseBillAllocations, stockLots, warehouses, withTenantTx } from '@tezaccount/db';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { goodsReceiptFixture, receivedBill } from './goods-receipt.fixture.js';
import { extractPdfText } from './pdf-text.helper.js';

type Fixture = Awaited<ReturnType<typeof goodsReceiptFixture>>;
const overview = '/api/purchases/overview?tab=bills&slim=1&registerOnly=1&limit=50';
const freight = { accountCode: NOMINAL_CODES.OPERATING_EXPENSE, description: 'Freight', amountMajor: '10.05', taxRatePct: 0 };

async function postBill(f: Fixture, data: object) {
  const response = await f.post('bills', { supplierId: f.supplierId, billDate: f.date, ...data });

  expect(response.status, await response.clone().text()).toBe(201);
  const { bill } = await response.json() as { bill: { id: string; billNumber: string } };

  return { ...bill, path: '/api/purchases/bills/' + bill.id + '/goods-receipt/pdf' };
}

async function pdf(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('application/pdf');
  expect(response.headers.get('cache-control')).toContain('no-store');

  return extractPdfText(Buffer.from(await response.arrayBuffer()));
}

function snapshot(f: Fixture) {
  return withTenantTx(f.db, f.organizationId, async tx => ({
    lots: await tx.select().from(stockLots),
    receipts: await tx.select().from(fulfillmentNotes),
    journals: await tx.select().from(journalEntries),
  }));
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Supplier Bill Goods Receipt Note', () => {
  it('prints direct stock quantities, omitting expenses and prices, with no new receipt, stock or journal', async () => {
    const f = await goodsReceiptFixture();
    const bill = await postBill(f, {
      lines: [
        { productId: f.productId, qty: 1, unitCostMajor: '1200.51', serialNumber: 'SN-BLUE', lotCode: 'Blue' },
        { productId: f.productId, qty: 1.2501, unitCostMajor: '1200.51', lotCode: 'White' },
      ],
      expenseLines: [freight],
    });
    const before = await snapshot(f);
    const response = await f.app.request(bill.path);

    expect(response.headers.get('content-disposition')).toContain('GRNVI-' + bill.billNumber);
    const text = await pdf(response);

    for (const value of ['GOODS RECEIPT NOTE', 'Supplier Bill', 'GRNVI', bill.billNumber, 'Parts Supplier', 'Filter', 'Blue', 'SN-BLUE', 'White', '1.2501', 'Billed qty (base units) 2.2501']) {
      expect(text).toContain(value);
    }

    expect(text).not.toMatch(/Freight|1,?200\.51|10\.05|PKR|Cost|Rate|Source receipt|Purchase Order/);
    expect(await pdf(await f.app.request(bill.path))).toBe(text);
    expect(before.receipts).toHaveLength(0);
    expect(await snapshot(f)).toEqual(before);
    expect(await (await f.app.request(overview)).json()).toMatchObject({ bills: [{ id: bill.id, canPrintGoodsReceipt: true }] });
  });

  it('prints only the allocation to this bill and retains the independent Purchase Order receipt', async () => {
    const f = await goodsReceiptFixture();
    const data = await receivedBill(await f.post('goods-receipts', f.receive(6)), f, 4);
    const bill = await postBill(f, data);
    const before = await snapshot(f);
    const po = await pdf(await f.app.request('/api/purchases/goods-receipts/' + data.sourceReceiptId + '/pdf'));
    const text = await pdf(await f.app.request(bill.path));

    expect(po).toContain('Purchase Order');
    expect(po).toContain('Received quantity 6');
    expect(po).not.toContain('GRNVI');
    expect(text).toContain('Source receipt ' + before.receipts[0]?.docNumber);
    expect(text).toContain(before.lots[0]?.lotCode);
    expect(text).toContain('Billed qty (base units) 4');
    expect(text).not.toMatch(/Received quantity|40\.04|60\.06|PKR|Cost|Rate/);
    expect(await snapshot(f)).toEqual(before);
    await f.balances(10, 6, 4, 6006n, 2002n, 4004n);
    expect(await (await f.app.request(overview)).json()).toMatchObject({ bills: [{ id: bill.id, canPrintGoodsReceipt: true }] });
    expect((await f.post('bills/' + bill.id + '/void', { reason: 'Correct shipment', voidDate: f.date })).status).toBe(200);
    expect((await f.app.request(bill.path)).status).toBe(404);
    expect(await (await f.app.request(overview)).json()).toMatchObject({ bills: [{ canPrintGoodsReceipt: false }] });
  });

  it('requires the source and receipt permissions, an in-tenant Supplier Bill and stock', async () => {
    const f = await goodsReceiptFixture();
    const bill = await postBill(f, { lines: [{ productId: f.productId, qty: 1, unitCostMajor: '100' }] });
    const viewOnly = f.appFor({ supplier_bills: ['view'], grn: ['view'] });

    expect((await viewOnly.request(bill.path)).status).toBe(403);
    expect(await (await viewOnly.request(overview)).json()).toMatchObject({ bills: [{ canPrintGoodsReceipt: false }] });
    expect((await f.appFor({ grn: ['view', 'print'] }).request(bill.path)).status).toBe(403);
    expect((await f.appFor({ supplier_bills: ['view'], grn: ['print'] }).request(bill.path)).status).toBe(403);
    expect((await f.appFor({ supplier_bills: ['view'], grn: ['view', 'print'] }).request(bill.path)).status).toBe(200);
    expect((await (await goodsReceiptFixture()).app.request(bill.path)).status).toBe(404);
    const expense = await postBill(f, { lines: [], expenseLines: [freight] });

    expect((await f.app.request(expense.path)).status).toBe(404);
    expect(await (await f.app.request(overview)).json()).toMatchObject({
      bills: expect.arrayContaining([expect.objectContaining({ id: expense.id, canPrintGoodsReceipt: false })]),
    });
  });

  it('rejects a second receipt at posting and refuses to print mixed historical allocations', async () => {
    const f = await goodsReceiptFixture();
    const first = await receivedBill(await f.post('goods-receipts', f.receive(3)), f, 1);
    const second = await receivedBill(await f.post('goods-receipts', f.receive(2, 3)), f, 1);
    const mixed = await f.post('bills', { ...first, lines: [...first.lines, ...second.lines] });

    expect(mixed.status, await mixed.clone().text()).toBe(409);
    const bill = await postBill(f, first);
    const other = await postBill(f, second);

    await withTenantTx(f.db, f.organizationId, tx => tx.update(purchaseBillAllocations)
      .set({ billId: bill.id }).where(eq(purchaseBillAllocations.billId, other.id)));
    const result = await f.app.request(bill.path);

    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({ code: 'INCONSISTENT_BILL_RECEIPT' });
  });

  it('refuses a single header for conflicting Warehouse IDs or receipt dates', async () => {
    const f = await goodsReceiptFixture();
    const bill = await postBill(f, {
      lines: ['Blue', 'White'].map(lotCode => ({ productId: f.productId, qty: 1, unitCostMajor: '100', lotCode })),
    });

    const warehouseId = await withTenantTx(f.db, f.organizationId, async tx => {
      const [original] = await tx.select({ id: warehouses.id, name: warehouses.name })
        .from(warehouses).innerJoin(stockLots, eq(stockLots.warehouseId, warehouses.id));

      if (!original) {
        throw new Error('Missing original Warehouse');
      }

      const [other] = await tx.insert(warehouses).values({
        organizationId: f.organizationId, code: 'SECOND', name: original.name,
      }).returning();

      if (!other) {
        throw new Error('Missing second Warehouse');
      }

      await tx.update(stockLots).set({ warehouseId: other.id }).where(eq(stockLots.lotCode, 'White'));

      return original.id;
    });

    expect((await f.app.request(bill.path)).status).toBe(409);
    await withTenantTx(f.db, f.organizationId, tx => tx.update(stockLots)
      .set({ warehouseId, receivedDate: '2026-01-03' }).where(eq(stockLots.lotCode, 'White')));
    expect((await f.app.request(bill.path)).status).toBe(409);
  });
});
