import { describe, expect, it } from 'vitest';
import { addDaysIso } from '@tezaccount/accounting-core';
import { salesInvoices, salesOrderLines, salesOrders, stockLots, withTenantTx } from '@tezaccount/db';
import { eq } from 'drizzle-orm';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import type { listSalesOrders } from '../modules/sales/sales-order-list.query.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

async function setup(qty = 3, price = '1000') {
  const { request, customerId, line, past, orgId } = await shop();
  const result = await request('sales/orders', {
    customerId, docDate: past, lines: [{ ...line, qty, unitPriceMajor: price }, { ...line, qty: 1 }],
  });
  const { order } = await result.json() as { order: { id: string } };
  const route = 'sales/orders/' + order.id;
  const get = async () => (await request('sales/orders')).json() as Promise<Awaited<ReturnType<typeof listSalesOrders>>>;
  const current = async () => (await get()).orders[0];
  const items = (await current())?.items ?? [];
  const first = items[0]?.id ?? '';
  const second = items[1]?.id ?? '';
  const reversal = { reason: 'Returned undelivered', voidDate: today };
  const ship = async (expectedVersion: number, orderLineId: string, quantity: number) => {
    const response = await request(route + '/dispatch', {
      expectedVersion, docDate: past, lines: [{ orderLineId, qty: quantity }],
    });

    expect(response.status, await response.clone().text()).toBe(201);

    return (await response.json() as { dispatch: { id: string } }).dispatch.id;
  };
  const invoiceDate = addDaysIso(past, 1);
  const invoice = async (expectedVersion: number, dispatchId?: string) => {
    const posted = await request(route + '/invoice', { dispatchId, expectedVersion, invoiceDate });

    expect(posted.status, await posted.clone().text()).toBe(201);

    return (await posted.json() as { invoiceId: string }).invoiceId;
  };
  const stock = () => withTenantTx(db, orgId, tx => tx.select({ left: stockLots.qtyRemainingBase }).from(stockLots));
  const run = async (presetName: string, toDate: string, engineId = 'fulfillment_notes') => {
    const response = await request('reports/run', { engineId, presetName, toDate });

    expect(response.status, await response.clone().text()).toBe(200);

    return (await response.json() as { report: ReportExecutionResult }).report.rows;
  };

  return { request, past, orgId, route, current, first, second, reversal, ship, invoiceDate, invoice, stock, run };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('partial dispatch and linked Invoices', () => {
  it('rejects a redelivery or reissue before the reversal of a direct Invoice', async () => {
    const { request, past, orgId, route, reversal, invoiceDate, invoice, stock } = await setup();
    const id = await invoice(1);

    expect((await request('sales/invoices/' + id + '/void', reversal)).status).toBe(200);
    expect((await request(route + '/dispatch', { docDate: past, expectedVersion: 3 })).status).toBe(409);
    expect((await request(route + '/invoice', { invoiceDate, expectedVersion: 3 })).status).toBe(409);
    expect(await stock()).toEqual([{ left: '12.0000' }]);
    expect((await request(route + '/invoice', { invoiceDate: today, expectedVersion: 3 })).status).toBe(201);
    await assertTenantInvariants(db, orgId, 'direct Invoice reopening date');
  });

  it('bills and reverses only the selected GDN and reconstructs each note through the cutoff', async () => {
    const { request, past, orgId, route, current, first, second, reversal, ship, invoiceDate, invoice, stock, run } = await setup();
    const note = await ship(1, first, 1.25);
    const unbilled = await ship(2, first, 0.75);

    expect(await current()).toMatchObject({
      status: 'partially_dispatched', dispatched: '2', invoiced: '0', items: [{ remaining: '1' }, { remaining: '1' }],
    });
    expect(await run('so_aged_pending', today, 'order_pipeline')).toMatchObject([{ open: 1, unbilled: 2 }, { open: 1, unbilled: 0 }]);
    const id = await invoice(3, note);

    expect(await current()).toMatchObject({ status: 'partially_invoiced', dispatched: '2', invoiced: '1.25' });
    expect(await run('gdn_products', past)).toMatchObject([{ open: 2 }]);
    expect(await run('gdn_products', invoiceDate)).toMatchObject([{ open: 0.75, billed: 1.25 }]);
    expect(await run('gdn_pending', invoiceDate)).toMatchObject([{ qty: 0.75 }]);
    const third = await ship(4, second, 1);
    const lastId = await invoice(5, third);

    expect((await request(route + '/dispatch/' + note + '/void', reversal)).status).toBe(409);
    expect((await request('sales/invoices/' + id + '/void', reversal)).status).toBe(200);
    expect(await current()).toMatchObject({ dispatched: '1.75', invoiced: '1', items: [{ remaining: '2.25' }, { remaining: '0' }] });
    expect(await stock()).toEqual([{ left: '10.2500' }]);
    expect(await run('gdn_products', invoiceDate)).toMatchObject([{ open: 0.75, billed: 2.25 }]);
    expect((await request(route + '/dispatch/' + unbilled + '/void', reversal)).status).toBe(200);
    expect(await run('gdn_products', today)).toMatchObject([{ billed: 1, open: 0 }]);
    expect(await run('gdn_products', invoiceDate)).toMatchObject([{ open: 0.75, billed: 2.25 }]);
    expect(await current()).toMatchObject({ status: 'partially_invoiced', actions: { canDispatch: true, canInvoice: false } });
    expect((await request('sales/invoices/' + lastId + '/void', reversal)).status).toBe(200);
    expect(await current()).toMatchObject({ status: 'approved', ordered: '4', dispatched: '0', invoiced: '0' });
    expect(await stock()).toEqual([{ left: '12.0000' }]);
    await assertTenantInvariants(db, orgId, 'independent reversals');
  });

  it('preserves money and stock under replay, competing shipment and competing invoice attempts', async () => {
    const { request, past, orgId, route, current, first, second, ship, stock, invoiceDate, reversal } = await setup();
    const base = { docDate: past, expectedVersion: 1 };
    const send = (id: string, qty: number, key?: string) => request(route + '/dispatch', {
      ...base, lines: [{ orderLineId: id, qty }],
    }, key);
    const key = crypto.randomUUID();
    const both = await Promise.all([send(second, 1, key), send(second, 1, key)]);

    expect(both.map(x => x.status)).toEqual([201, 201]);
    expect((await send(first, 1, key)).status).toBe(409);
    const one = await ship(2, first, 1);
    const invBody = { invoiceDate, dispatchId: one, expectedVersion: 3 };
    const attempts = await Promise.all([request(route + '/invoice', invBody), request(route + '/invoice', invBody)]);

    expect(attempts.map(x => x.status).sort()).toEqual([201, 409]);
    const issue = { expectedVersion: 4, docDate: past, lines: [{ orderLineId: first, qty: 2 }] };
    const results = await Promise.all([request(route + '/dispatch', issue), request(route + '/dispatch', issue)]);

    expect(results.map(x => x.status).sort()).toEqual([201, 409]);
    const response = await request(route + '/invoice', { invoiceDate, expectedVersion: 5 });
    expect(response.status, await response.clone().text()).toBe(201);
    const { invoiceId } = await response.json() as { invoiceId: string };

    expect(await current()).toMatchObject({ status: 'completed', dispatched: '4', invoiced: '4' });
    expect(await stock()).toEqual([{ left: '8.0000' }]);
    const amounts = await withTenantTx(db, orgId, tx => tx.select({ total: salesInvoices.totalMinor }).from(salesInvoices));

    expect(amounts.map(row => row.total)).toEqual(expect.arrayContaining([100000n, 300000n]));
    expect((await request('sales/invoices/' + invoiceId + '/void', reversal)).status).toBe(200);
    expect(await current()).toMatchObject({ status: 'partially_invoiced', dispatched: '1', invoiced: '1' });
    expect(await stock()).toEqual([{ left: '11.0000' }]);
    await assertTenantInvariants(db, orgId, 'combined dispatch Invoice');
  });

  it('refuses unsupported precision, overdelivery, duplicate IDs, stale versions, foreign lines and split rounding', async () => {
    const { request, past, orgId, route, current, first, ship, invoiceDate, stock } = await setup(1, '1000.01');
    const send = (qty: number) => request(route + '/dispatch', { docDate: past, expectedVersion: 1, lines: [{ orderLineId: first, qty }] });

    for (const qty of [0, -1, 1.0001, 0.00001]) {
      expect((await send(qty)).status).toBe(400);
    }

    const wrong = (lines: object[]) => request(route + '/dispatch', { docDate: past, expectedVersion: 1, lines });

    expect((await wrong([])).status).toBe(400);
    expect((await wrong([{ orderLineId: first, qty: 0.1 }, { orderLineId: first.toUpperCase(), qty: 0.1 }])).status).toBe(400);
    expect((await wrong([{ orderLineId: (await setup()).first, qty: 1 }])).status).toBe(400);
    const note = await ship(1, first, 0.5);

    expect((await send(0.5)).status).toBe(409);
    expect((await request(route + '/invoice', { expectedVersion: 2, dispatchId: note, invoiceDate })).status).toBe(409);
    expect(await stock()).toEqual([{ left: '11.5000' }]);
    await expect(withTenantTx(db, orgId, tx => tx.update(salesOrders).set({ status: 'partially_invoiced' }))).rejects.toThrow();
    await ship(2, first, 0.5);
    const response = await request(route + '/invoice', { expectedVersion: 3, invoiceDate });

    expect(response.status, await response.clone().text()).toBe(201);
    expect(await current()).toMatchObject({ invoiced: '1', status: 'partially_invoiced' });
    expect(await withTenantTx(db, orgId, tx => tx.select().from(salesOrderLines).where(eq(salesOrderLines.id, first))))
      .toMatchObject([{ qtyInvoiced: '1.0000' }]);
    await assertTenantInvariants(db, orgId, 'fractional dispatch Invoice');
  });

  it('posts cumulative discount pennies exactly, defaults a stale due date and permits explicit fulfillment', async () => {
    const { request, orgId, past, line, customerId } = await shop();
    const result = await request('sales/pipeline', {
      docType: 'SO', customerId, docDate: past, dueDate: past,
      lines: [{ productId: line.productId, qty: 3, unitPriceMajor: '3.33', itemDiscountPct: 10 }],
    });

    expect(result.status, await result.clone().text()).toBe(201);

    const list = await (await request('sales/orders')).json() as Awaited<ReturnType<typeof listSalesOrders>>;
    const order = list.orders[0];
    const path = 'sales/orders/' + order?.id;
    const ship = async (qty: number, expectedVersion: number) => request(path + '/dispatch', {
      expectedVersion, docDate: today, lines: [{ orderLineId: order?.items[0]?.id, qty }],
    });

    expect((await ship(1, 1)).status).toBe(201);
    expect((await request(path + '/invoice', { invoiceDate: today, dueDate: past, expectedVersion: 2 })).status).toBe(409);
    expect((await request(path + '/invoice', { invoiceDate: today, expectedVersion: 2 })).status).toBe(201);
    expect((await request(path + '/fulfill', {})).status).toBe(409);
    expect((await ship(2, 3)).status).toBe(201);
    expect((await request(path + '/invoice', { invoiceDate: today, expectedVersion: 4 })).status).toBe(201);

    const invoices = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoices).orderBy(salesInvoices.invoiceNumber));
    const dueDate = addDaysIso(today, 30);

    expect(invoices).toMatchObject([
      { discountMinor: 33n, totalMinor: 300n, dueDate }, { discountMinor: 67n, totalMinor: 599n, dueDate },
    ]);
    const [a, b] = invoices;

    if (!a || !b) {
      throw new Error('Missing invoices');
    }

    await expect(withTenantTx(db, orgId, tx => tx.update(salesInvoices)
      .set({ sourceDispatchId: b.sourceDispatchId }).where(eq(salesInvoices.id, a.id)))).rejects.toThrow();
    expect((await request(path + '/fulfill', {})).status).toBe(200);
    expect((await request(path + '/fulfill', {})).status).toBe(409);
    await assertTenantInvariants(db, orgId, 'partial discount and terms');
  });
});
