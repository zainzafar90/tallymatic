import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, inventoryCostLayers, journalLines, salesInvoiceLines, withTenantTx } from '@tezaccount/db';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

async function sale(otherUnit = false) {
  const { request, orgId, customerId, line, past } = await shop();
  const [source] = await withTenantTx(db, orgId, tx => tx.select().from(inventoryCostLayers));
  let businessUnitId: string | undefined;

  if (otherUnit) {
    const added = await request('masters/business-units', { code: 'B', name: 'Unit B', priorityRank: 2 });

    businessUnitId = (await added.json() as { businessUnit: { id: string } }).businessUnit.id;
  }

  const invoice = await request('sales/invoices', { customerId, invoiceDate: past, lines: [{ ...line, qty: 2, businessUnitId }] });
  const { invoiceId } = await invoice.json() as { invoiceId: string };
  const [sold] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.invoiceId, invoiceId)));

  if (!source || !sold) {
    throw new Error('Missing inventory or invoice');
  }

  const freight = () => request('manufacturing/landed-costs', {
    date: today, reference: 'Freight', totalChargesMajor: '120.01', targetCostLayerIds: [source.id],
    allocationMethod: 'exact', exactChargesByLayerMajor: { [source.id]: '120.01' },
  });
  const credit = (creditDate: string) => request('sales/credits', {
    invoiceId, creditDate, restockType: 'good_stock', lines: [{ productId: line.productId, qty: 1 }],
  });
  const claim = () => request('claims', {
    customerId, invoiceId, invoiceLineId: sold.id, claimDate: today, qty: 1, resolution: 'invoice_credit',
    reason: 'Faulty item',
  });
  const cancel = () => request('sales/invoices/' + invoiceId + '/void', { reason: 'Wrong customer', voidDate: today });

  return { freight, credit, claim, cancel, orgId, past };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Landed Cost on sold units', () => {
  it('posts capitalized freight to the receiving Business Unit for each lot of a Product', async () => {
    const { request, orgId, line, supplierId } = await shop();
    const added = await request('masters/business-units', { code: 'B', name: 'Unit B', priorityRank: 2 });
    const { businessUnit } = await added.json() as { businessUnit: { id: string } };
    const purchase = await request('purchases/bills', {
      supplierId, billDate: today, lines: [
        { productId: line.productId, qty: 2, unitCostMajor: '100' },
        { productId: line.productId, qty: 4, unitCostMajor: '100', businessUnitId: businessUnit.id },
      ],
    });
    const { bill } = await purchase.json() as { bill: { id: string } };
    const layers = await withTenantTx(db, orgId, tx => tx.select().from(inventoryCostLayers)
      .where(eq(inventoryCostLayers.sourceId, bill.id)));
    const charge = await request('manufacturing/landed-costs', {
      date: today, reference: 'Freight', totalChargesMajor: '60', targetCostLayerIds: layers.map(row => row.id),
      allocationMethod: 'by_value',
    });

    expect(charge.status, await charge.clone().text()).toBe(201);
    const stock = await withTenantTx(db, orgId, tx => tx.select({
      unit: journalLines.businessUnitId, debit: journalLines.debitBaseMinor,
    }).from(journalLines).innerJoin(accounts, eq(journalLines.accountId, accounts.id))
      .where(eq(accounts.code, NOMINAL_CODES.STOCK)));

    expect(stock.filter(row => row.unit === businessUnit.id).reduce((sum, row) => sum + row.debit, 0n)).toBe(44000n);
    await assertTenantInvariants(db, orgId);
  });

  it('uses exact original line values through foreign rounding and earlier freight', async () => {
    const { request, orgId, line, customerId, supplierId } = await shop();
    const purchase = await request('purchases/bills', {
      supplierId, billDate: today, currencyCode: 'CNY', exchangeRate: '38.50', lines: [
        { productId: line.productId, qty: 1000, unitCostMajor: '0.01' },
        { productId: line.productId, qty: 10, unitCostMajor: '1.00' },
      ],
    });

    expect(purchase.status, await purchase.clone().text()).toBe(201);
    const { bill } = await purchase.json() as { bill: { id: string } };
    const layers = await withTenantTx(db, orgId, tx => tx.select().from(inventoryCostLayers)
      .where(eq(inventoryCostLayers.sourceId, bill.id)));
    const clips = layers.find(row => Number(row.qtyInBase) === 1000);

    expect(layers.map(row => row.remainingCostMinor)).toEqual([38500n, 38500n]);
    expect(clips?.lotId).toBeTruthy();
    const sold = await request('sales/invoices', {
      customerId, invoiceDate: today, lines: [{ ...line, qty: 1000, lotId: clips?.lotId }],
    });

    expect(sold.status, await sold.clone().text()).toBe(201);

    for (const reference of ['Freight', 'Customs']) {
      const charge = await request('manufacturing/landed-costs', {
        date: today, reference, totalChargesMajor: '155', targetCostLayerIds: layers.map(row => row.id),
        allocationMethod: 'by_value',
      });

      expect(charge.status, await charge.clone().text()).toBe(201);
      expect(await charge.json()).toMatchObject({ landedCost: { capitalized: 77.50, cogsCatchup: 77.50 } });
    }

    await assertTenantInvariants(db, orgId);
  });

  it.each([true, false])('restores every minor unit of COGS to the selling unit with override %s', async override => {
    const { freight, credit, claim, orgId } = await sale(override);

    expect((await freight()).status).toBe(201);
    expect((await credit(today)).status).toBe(201);
    expect((await claim()).status).toBe(201);
    const stock = await withTenantTx(db, orgId, tx => tx.select().from(inventoryCostLayers));
    const cogs = await withTenantTx(db, orgId, tx => tx.select({
      unit: journalLines.businessUnitId, debit: journalLines.debitBaseMinor, credit: journalLines.creditBaseMinor,
    }).from(journalLines)
      .innerJoin(accounts, eq(journalLines.accountId, accounts.id)).where(eq(accounts.code, NOMINAL_CODES.COGS)));

    expect(stock.reduce((sum, row) => sum + (row.remainingCostMinor ?? 0n), 0n)).toBe(252001n);
    expect(cogs.length).toBeGreaterThan(0);

    for (const unit of new Set(cogs.map(row => row.unit))) {
      expect(cogs.filter(row => row.unit === unit).reduce((sum, row) => sum + row.debit - row.credit, 0n)).toBe(0n);
    }

    await assertTenantInvariants(db, orgId);
  });

  it('does not strand freight on goods already returned', async () => {
    const { freight, credit, past } = await sale();

    expect((await credit(past)).status).toBe(201);
    expect((await freight()).status).toBe(409);
  });

  it('rejects a return before its allocated cost or a void that leaves COGS', async () => {
    const { freight, credit, cancel, past } = await sale();

    expect((await freight()).status).toBe(201);
    expect((await credit(past)).status).toBe(409);
    expect((await cancel()).status).toBe(409);
  });
});
