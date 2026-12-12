import { describe, expect, it } from 'vitest';
import { withTenantTx } from '@tezaccount/db';
import { reconstructHistoricalLayersTx } from '../modules/reports/historical-stock.helper.js';
import { goodsReceiptFixture } from './goods-receipt.fixture.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

async function expectOverlap(response: Response) {
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: 'SERIAL_RECEIPT_OVERLAP' });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Serial reuse on purchase', () => {
  it.each(['goods-receipts', 'bills'])('reserves a serial until its %s reversal', async source => {
    const f = await goodsReceiptFixture();
    const receive = (date: string, serialNumber: string) => source === 'goods-receipts'
      ? f.post(source, { ...f.receive(1, 0, serialNumber), receiptDate: date })
      : f.post(source, {
        supplierId: f.supplierId, billDate: date, sourcePoId: f.sourcePoId,
        lines: [{ productId: f.productId, qty: 1, unitCostMinor: '1001', serialNumber }],
      });
    const first = await receive('2026-06-02', 'SN-1');

    expect(first.status, await first.clone().text()).toBe(201);
    const document = await first.json() as { receipt?: { id: string }; bill?: { id: string } };
    const id = document.receipt?.id ?? document.bill?.id;
    const voidDate = '2026-06-10';

    expect((await f.post(`${source}/${id}/void`, { voidDate, reason: 'Incorrect shipment' })).status).toBe(200);
    await expectOverlap(await receive('2026-06-03', ' sn-1 '));
    expect((await receive(voidDate, 'sn-1')).status).toBe(201);
    const stock = (date: string) => withTenantTx(f.db, f.organizationId, tx =>
      reconstructHistoricalLayersTx(tx, f.organizationId, date));

    expect(await stock('2026-06-05')).toMatchObject([{ layerDate: '2026-06-02', qtyAsOf: 1 }]);
    expect(await stock(voidDate)).toMatchObject([{ layerDate: voidDate, qtyAsOf: 1 }]);
    await assertTenantInvariants(f.db, f.organizationId);
  });

  it('rolls back a whole bill reusing a serial before its Sale and allows reuse on the Sale date', async () => {
    const { request, orgId, customerId, supplierId, past, line } = await shop();
    const bill = (billDate: string, ...serials: string[]) => request('purchases/bills', {
      supplierId, billDate, lines: serials.map(serialNumber => ({
        productId: line.productId, qty: 1, unitCostMajor: '200', serialNumber,
      })),
    });
    const serialNumber = 'SN-2';

    expect((await bill(past, serialNumber)).status).toBe(201);
    expect((await request('sales/invoices', {
      customerId, invoiceDate: today, lines: [{ ...line, serialNumber }],
    })).status).toBe(201);
    await expectOverlap(await bill(past, 'SN-3', serialNumber));
    expect((await bill(today, 'SN-3', serialNumber)).status).toBe(201);
    await assertTenantInvariants(db, orgId);
  });
});
