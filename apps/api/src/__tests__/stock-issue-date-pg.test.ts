import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { addDaysIso } from '@tezaccount/accounting-core';
import { stockLots, withTenantTx } from '@tezaccount/db';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Stock availability on the document date', () => {
  it('rejects a Supplier Credit before intake or its linked Supplier Bill', async () => {
    const { request, orgId, line, supplierId, past } = await shop();
    const { productId } = line;
    const credit = (creditDate: string, billId?: string) => request('purchases/credits', {
      supplierId, billId, productId, creditDate, qty: 1, reason: 'Damaged on arrival',
    });

    expect((await credit(addDaysIso(past, -1))).status).toBe(400);
    const response = await request('purchases/bills', {
      supplierId, billDate: today, lines: [{ productId, qty: 1, unitCostMajor: '200' }],
    });

    expect(response.status).toBe(201);
    const { bill } = await response.json() as { bill: { id: string } };

    expect((await credit(past, bill.id)).status).toBe(400);
    expect((await credit(today, bill.id)).status).toBe(201);
    await assertTenantInvariants(db, orgId);
  });

  it('respects the arrival date of a replacement serial even when older units exist', async () => {
    const { request, orgId, customerId, supplierId, past, line } = await shop();
    const invoice = await request('sales/invoices', { customerId, invoiceDate: past, lines: [line] });
    const { invoiceId } = await invoice.json() as { invoiceId: string };
    const result = await request('sales/returnable-lines?invoiceId=' + invoiceId);
    const { lines } = await result.json() as { lines: { lineId: string }[] };
    const serialNumber = 'REPLACEMENT-01';
    const stock = await request('purchases/bills', {
      supplierId, billDate: today, lines: [{ productId: line.productId, qty: 1, unitCostMajor: '200', serialNumber }],
    });

    expect(stock.status).toBe(201);
    const [lot] = await withTenantTx(db, orgId, tx => tx.select().from(stockLots).where(eq(stockLots.serialNumber, serialNumber)));
    const swap = (claimDate: string) => request('claims', {
      customerId, invoiceId, invoiceLineId: lines[0]?.lineId, claimDate, qty: 1, resolution: 'direct_swap',
      reason: 'Faulty display', replacementLotId: lot?.id,
    });

    expect(lot).toBeDefined();
    expect((await swap(past)).status).toBe(400);
    expect((await swap(today)).status).toBe(201);
    await assertTenantInvariants(db, orgId);
  });

  it('keeps original FIFO age but prevents issues before transfer into the Warehouse', async () => {
    const { request, orgId, line, customerId, past } = await shop();
    const sites = await (await request('inventory/warehouses-overview')).json() as { warehouses: Array<{ id: string; isDefault: boolean }> };
    const home = sites.warehouses.find(w => w.isDefault)?.id;
    const created = await request('inventory/warehouses', { code: 'S2', name: 'Side Warehouse' });
    const { warehouse } = await created.json() as { warehouse: { id: string } };
    const unit = { productId: line.productId, serialNumber: 'MOVING-01', qty: 1 };
    const adjustment = (direction: string, date: string) => request('inventory/adjustments', {
      ...unit, direction, date, warehouseId: warehouse.id, unitCostMajor: '200',
    });
    const transfer = (transferDate: string) => request('inventory/transfers', {
      ...unit, transferDate, fromWarehouseId: warehouse.id, toWarehouseId: home,
    });

    expect((await adjustment('in', past)).status).toBe(201);
    expect((await adjustment('out', addDaysIso(past, -1))).status).toBe(400);
    expect((await transfer(addDaysIso(past, -1))).status).toBe(400);
    expect((await transfer(today)).status).toBe(201);

    const sell = (invoiceDate: string) => request('sales/invoices', { customerId, invoiceDate, lines: [unit] });

    expect((await sell(past)).status).toBe(400);
    expect((await sell(today)).status).toBe(201);
    await assertTenantInvariants(db, orgId);
  });

  it('cannot settle a returned unit before its entry into Quarantine Stock', async () => {
    const { request, orgId, line, customerId, supplierId, past } = await shop();
    const invoice = await request('sales/invoices', { customerId, invoiceDate: past, lines: [line] });
    const { invoiceId } = await invoice.json() as { invoiceId: string };
    const returned = await request('sales/credits', {
      invoiceId, creditDate: today, restockType: 'quarantine_claim', lines: [{ productId: line.productId, qty: 1 }],
    });

    expect(returned.status).toBe(201);

    const [lot] = await withTenantTx(db, orgId, tx => tx.select().from(stockLots).where(eq(stockLots.sourceDocType, 'SC')));
    const settle = (settledDate: string) => request('claims/settle-quarantine-lot', {
      lotId: lot?.id, supplierId, settledDate, qty: 1, outcome: 'supplier_replacement',
    });

    expect(lot).toBeDefined();
    expect((await settle(past)).status).toBe(400);
    expect((await settle(today)).status).toBe(200);
    await assertTenantInvariants(db, orgId);
  });
});
