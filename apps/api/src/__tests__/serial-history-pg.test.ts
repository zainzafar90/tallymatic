import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { salesInvoiceLines, stockLots, withTenantTx } from '@tezaccount/db';
import { runOpsAndTaxEngine } from '../modules/reports/engines-ops-tax.js';
import type { ReportRunRequest } from '../modules/reports/report-types.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Serialized inventory', () => {
  it('pins the exact unit, preserves its identity on return and rejects concurrent duplicates', async () => {
    const { request, orgId, customerId, line } = await shop();
    const serialNumber = 'ABC-019';
    const adjustment = { direction: 'in', date: today, productId: line.productId, qty: 1, serialNumber };
    const adjust = (payload: object, key = crypto.randomUUID()) => request('inventory/adjustments', payload, key);
    const race = await Promise.all([adjust(adjustment), adjust({ ...adjustment, serialNumber: ' abc-019 ' })]);

    expect(race.map(r => r.status).sort()).toEqual([201, 409]);
    expect((await adjust({ ...adjustment, serialNumber: 'NEW', qty: 2 })).status).toBe(400);
    const key = crypto.randomUUID();

    expect((await adjust({ ...adjustment, serialNumber: 'S2' }, key)).status).toBe(201);
    expect((await adjust({ ...adjustment, serialNumber: 'S2' }, key)).status).toBe(201);
    expect((await adjust({ ...adjustment, serialNumber: 'S3' }, key)).status).toBe(409);
    const sale = (serial: string) => request('sales/invoices', { customerId, invoiceDate: today, lines: [{ ...line, serialNumber: serial }] });
    const sold = await sale(serialNumber);

    expect(sold.status).toBe(201);
    const { invoiceId } = await sold.json() as { invoiceId: string };
    const [soldLine] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.invoiceId, invoiceId)));

    expect(soldLine?.serialNumber?.toUpperCase()).toBe(serialNumber);
    expect((await sale(serialNumber)).status).toBe(409);
    const credit = await request('sales/credits', {
      invoiceId, creditDate: today, restockType: 'good_stock',
      lines: [{ invoiceLineId: soldLine?.id, productId: line.productId, qty: 1 }],
    });

    expect(credit.status).toBe(201);
    const lots = await withTenantTx(db, orgId, tx => tx.select().from(stockLots).where(eq(stockLots.productId, line.productId)));

    expect(lots.filter(l => l.serialNumber?.toUpperCase() === serialNumber).map(l => Number(l.qtyRemainingBase)).sort()).toEqual([0, 1]);
    const history = await request('inventory/stock-history?q=abc-019&serialized=true');

    expect(history.status).toBe(200);
    expect(await history.json()).toMatchObject({ total: 2, onHand: '1.0000' });
    const unrelated = await shop();

    expect(await (await unrelated.request('inventory/stock-history?q=abc-019')).json()).toMatchObject({ total: 0 });
    await assertTenantInvariants(db, orgId, 'serialized credit');
  });

  it('moves a single unit on the transfer date and separates on-hand, Sales and activity', async () => {
    const { request, orgId, past, line, customerId } = await shop();
    const serialNumber = 'XFR-01';
    const sites = await (await request('inventory/warehouses-overview')).json() as { warehouses: Array<{ id: string; isDefault: boolean }> };
    const destination = sites.warehouses.find(w => w.isDefault)?.id;
    const { warehouse } = await (await request('inventory/warehouses', { code: 'S2', name: 'Side Warehouse' })).json() as { warehouse: { id: string } };
    const adjustment = { direction: 'in', date: past, warehouseId: warehouse.id, productId: line.productId, qty: 1, serialNumber };

    expect((await request('inventory/adjustments', adjustment)).status).toBe(201);
    const report = (presetName: string, filters: Partial<ReportRunRequest> = {}) => withTenantTx(db, orgId, tx => runOpsAndTaxEngine(tx, {
      engineId: 'serial_trace', basis: 'accrual', dataset: 'sales', presetName, ...filters, organizationId: orgId,
    }));

    expect((await report('Serial Stock', { warehouseId: warehouse.id })).rows).toMatchObject([{ serial: serialNumber, qty: 1 }]);
    const filter = { productIds: [line.productId, crypto.randomUUID()], categoryIds: [crypto.randomUUID()] };

    expect((await report('Serial Stock', filter)).rows).toEqual([]);
    expect((await report('Serial Stock', { productIds: filter.productIds })).rows).toMatchObject([{ serial: serialNumber }]);
    expect((await request('inventory/transfers', {
      transferDate: today, fromWarehouseId: warehouse.id, toWarehouseId: destination, productId: line.productId, qty: 1, serialNumber,
    })).status).toBe(201);
    const serial = { serialNumber: 'xfr-01' };

    expect((await report('Serial Stock', { ...serial, toDate: past })).rows).toMatchObject([{ warehouse: 'Side Warehouse', qty: 1 }]);
    expect((await report('Stock Quantity', { productId: line.productId })).totals.units).toBe(13);
    expect((await report('Serial Reconciliation')).rows).toMatchObject([{ serialized: 1, unnumbered: 12, duplicates: 0 }]);
    expect((await report('Product Activity', { ...serial, warehouseId: warehouse.id, fromDate: today })).rows)
      .toMatchObject([{ incoming: 0, outgoing: 1, qty: -1 }]);
    const issue = (qty: number) => request('sales/invoices', { customerId, invoiceDate: today, lines: [{ ...line, qty }] });

    expect((await issue(13)).status).toBe(400);
    expect((await report('Stock Quantity')).totals.units).toBe(13);
    expect((await request('sales/invoices', { customerId, invoiceDate: today, lines: [{ ...line, serialNumber }] })).status).toBe(201);
    expect((await report('Serial Sales', serial)).rows).toMatchObject([{ serial: serialNumber, qty: 1 }]);
    expect((await report('Serial Sales', { warehouseId: warehouse.id })).rows).toEqual([]);
    expect((await report('Serial Stock')).rows).toEqual([]);
    expect((await report('Serial & Lot Trace', filter)).rows).toEqual([]);
    expect((await report('Serial Sales', filter)).rows).toEqual([]);
    const trace = await report('Serial & Lot Trace', serial);

    expect(trace.rows.map(r => [r.date, r.source, r.qty])).toEqual([[past, 'ADI', 1], [today, 'TRF', -1], [today, 'TRF', 1], [today, 'SI', -1]]);
    expect(trace.totals.netQuantity).toBe(0);
    expect((await report('Serial & Lot Trace', { serialNumber: 'unknown' })).rows).toEqual([]);
    await assertTenantInvariants(db, orgId, 'serialized transfer');
  });

  it('keeps the retired serial in Quarantine Stock until the Supplier replacement date', async () => {
    const { request, orgId, supplierId, past, customerId, line } = await shop();
    const serialNumber = 'DEVICE-1';
    const receipt = await request('purchases/bills', {
      supplierId, billDate: past, lines: [{ productId: line.productId, qty: 1, unitCostMajor: '200', serialNumber, supplierWarrantyDays: 90 }],
    });

    expect(receipt.status).toBe(201);
    const sale = await request('sales/invoices', { customerId, invoiceDate: past, lines: [{ ...line, serialNumber }] });

    expect(sale.status).toBe(201);
    const { invoiceId } = await sale.json() as { invoiceId: string };
    const credit = await request('sales/credits', {
      invoiceId, creditDate: past, restockType: 'quarantine_claim', lines: [{ productId: line.productId, qty: 1 }],
    });

    expect(credit.status).toBe(201);
    const lots = await withTenantTx(db, orgId, tx => tx.select().from(stockLots).where(eq(stockLots.serialNumber, serialNumber)));
    const lotId = lots.find(l => Number(l.qtyRemainingBase) > 0)?.id;

    expect(lotId).toBeDefined();
    const outcome = { lotId, outcome: 'supplier_replacement', settledDate: today, supplierId, qty: 1 };
    const settle = (payload: object) => request('claims/settle-quarantine-lot', payload);

    expect((await settle(outcome)).status).toBe(400);
    expect((await settle({ ...outcome, replacementSerial: 'DEVICE-2' })).status).toBe(200);
    const stock = (toDate: string, presetName = 'Serial Stock') => withTenantTx(db, orgId, tx => runOpsAndTaxEngine(tx, {
      engineId: 'serial_trace', basis: 'accrual', dataset: 'sales', presetName, toDate, organizationId: orgId,
    }));

    expect((await stock(past)).rows).toMatchObject([{ serial: serialNumber }]);
    expect((await stock(today)).rows).toMatchObject([{ serial: 'DEVICE-2' }]);
    expect((await stock(today, 'Serial & Lot Trace')).rows).toContainEqual(expect.objectContaining({ serial: serialNumber, source: 'RMA', qty: -1 }));
    await assertTenantInvariants(db, orgId, 'serialized replacement');
  });
});
