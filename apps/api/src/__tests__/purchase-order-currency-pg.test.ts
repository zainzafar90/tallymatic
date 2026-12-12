import { describe, expect, it } from 'vitest';
import { goodsReceiptFixture, receivedBill } from './goods-receipt.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Purchase Order currency', () => {
  it.each([
    { currencyCode: 'JPY', unitCostMajor: '100', exchangeRate: '2', minor: '100', base: 20000n },
    { currencyCode: 'USD', unitCostMajor: '12.34', exchangeRate: '250', minor: '1234', base: 308500n },
    { currencyCode: 'KWD', unitCostMajor: '1.235', exchangeRate: '900', minor: '1235', base: 111150n },
  ])('retains $currencyCode precision through receipt and billing', async ({ currencyCode, unitCostMajor, exchangeRate, minor, base }) => {
    const fx = { currencyCode, exchangeRate };
    const f = await goodsReceiptFixture(1, { ...fx, unitCostMajor });
    const overview = await f.app.request('/api/purchases/overview');
    const major = Number(unitCostMajor);

    expect(await overview.json()).toMatchObject({
      purchaseOrders: [{ currencyCode, total: major, totalMinor: minor, lines: [{ unitCost: major, unitCostMinor: minor }] }],
    });
    const report = await f.app.request('/api/reports/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engineId: 'order_pipeline', presetName: 'po_detail', groupBy: 'party' }),
    });

    expect(await report.json()).toMatchObject({ report: { rows: [{ total: major, groupTotal: major }] } });

    const bill = await receivedBill(await f.post('goods-receipts', f.receive(1)), f, 1);

    await f.balances(1, 1, 0, base, base, 0n);
    const response = await f.post('bills', { ...bill, ...fx, lines: [{ ...bill.lines[0], unitCostMajor }] });

    expect(response.status, await response.clone().text()).toBe(201);
    await f.balances(1, 1, 1, base, 0n, base);
  });

  it('requires a foreign price, accepts exact minor units and keeps the base currency default', async () => {
    const f = await goodsReceiptFixture();
    const order = { supplierId: f.supplierId, orderDate: f.date, lines: [{ productId: f.productId, qty: 1 }] };
    const foreign = { ...order, currencyCode: 'JPY', exchangeRate: '2' };
    const rejected = await f.post('orders', foreign);

    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toMatchObject({ code: 'MISSING_FOREIGN_COST' });
    const explicit = await f.post('orders', { ...foreign, lines: [{ ...order.lines[0], unitCostMinor: '157' }] });

    expect(await explicit.json()).toMatchObject({ purchaseOrder: { totalMinor: '157' } });
    expect(await (await f.post('orders', order)).json()).toMatchObject({ purchaseOrder: { totalMinor: '1001' } });
  });
});
