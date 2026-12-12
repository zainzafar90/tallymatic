import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  accounts, claims, inventoryCostLayers, journalLines, salesInvoiceLines, salesInvoices,
  stockLots, supplierBills, warehouses, withTenantTx,
} from '@tezaccount/db';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

async function sale(service = false) {
  const { orgId, request, customerId, supplierId, line, past } = await shop();
  let productId = line.productId;

  if (service) {
    const created = await request('masters/products', {
      code: 'LABOUR', name: 'Labour', productType: 'service', salePriceMajor: '100',
      defaultCustomerWarrantyDays: 30, warrantyCapPolicy: 'sale_relative',
    });

    expect(created.status).toBe(201);
    const { product } = await created.json() as { product: { id: string } };

    productId = product.id;
  }

  const invoice = await request('sales/invoices', {
    customerId, invoiceDate: past, lines: [{ productId, qty: 1, unitPriceMajor: '100' }],
  });

  expect(invoice.status).toBe(201);
  const { invoiceId } = await invoice.json() as { invoiceId: string };
  const [sold] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.invoiceId, invoiceId)));
  const reclassify = () => request('masters/products/' + productId, {
    productType: service ? 'stock' : 'service', purchaseCostMajor: '60',
  }, crypto.randomUUID(), 'PATCH');
  const credit = () => request('sales/credits', {
    invoiceId, creditDate: today, lines: [{ productId, qty: 1 }],
  });
  const claim = (replacementLotId?: string, qty = 1) => request('claims', {
    customerId, invoiceId, invoiceLineId: sold?.id, claimDate: today, qty, reason: 'Faulty item',
    resolution: replacementLotId ? 'direct_swap' : 'invoice_credit', replacementLotId,
  });
  const replacement = async (unitCostMajor: string) => {
    const lotCode = 'SPARE-01';
    const bill = await request('purchases/bills', {
      supplierId, billDate: today, lines: [{ productId, qty: 1, unitCostMajor, lotCode }],
    });

    expect(bill.status).toBe(201);
    const [lot] = await withTenantTx(db, orgId, tx => tx.select().from(stockLots).where(eq(stockLots.lotCode, lotCode)));

    expect(lot).toBeDefined();

    return lot?.id;
  };
  const returnedLayers = () => withTenantTx(db, orgId, tx => tx.select().from(inventoryCostLayers)
    .where(and(eq(inventoryCostLayers.productId, productId), eq(inventoryCostLayers.sourceType, 'SC'))));
  const readClaim = () => withTenantTx(db, orgId, tx => tx.select().from(claims).where(eq(claims.sourceInvoiceId, invoiceId)));

  return { orgId, invoiceId, supplierId, request, reclassify, credit, claim, replacement, returnedLayers, readClaim };
}

async function journalBalance(orgId: string, code: string) {
  const rows = await withTenantTx(db, orgId, tx => tx.select({
    debit: journalLines.debitBaseMinor, credit: journalLines.creditBaseMinor,
  }).from(journalLines).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).where(eq(accounts.code, code)));

  return rows.reduce((sum, row) => sum + row.debit - row.credit, 0n);
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Sale-time stock provenance', () => {
  it('keeps a service Sales Credit financial after the Product becomes stock', async () => {
    const { orgId, reclassify, credit, returnedLayers } = await sale(true);

    expect((await reclassify()).status).toBe(200);
    expect((await credit()).status).toBe(201);
    expect(await returnedLayers()).toHaveLength(0);
    expect(await journalBalance(orgId, NOMINAL_CODES.COGS)).toBe(0n);
    await assertTenantInvariants(db, orgId);
  });

  it('a service Claim cannot reverse a new catalogue cost or issue a replacement', async () => {
    const { orgId, reclassify, replacement, claim, readClaim } = await sale(true);

    expect((await reclassify()).status).toBe(200);
    expect((await claim(await replacement('120'))).status).toBe(400);
    expect((await claim()).status).toBe(201);
    expect(await readClaim()).toMatchObject([{ carryingCostMinor: 0n, quarantineLotId: null }]);
    expect(await journalBalance(orgId, NOMINAL_CODES.COGS)).toBe(0n);
    expect(await journalBalance(orgId, NOMINAL_CODES.WARRANTY_EXPENSE)).toBe(0n);
    await assertTenantInvariants(db, orgId);
  });

  it('restores the exact consumed cost after a stock Product becomes a service', async () => {
    const { orgId, reclassify, credit, returnedLayers } = await sale();

    expect((await reclassify()).status).toBe(200);
    expect((await credit()).status).toBe(201);
    expect(await returnedLayers()).toMatchObject([{ qtyRemainingBase: '1.0000', remainingCostMinor: 20000n }]);
    expect(await journalBalance(orgId, NOMINAL_CODES.COGS)).toBe(0n);
    await assertTenantInvariants(db, orgId);
  });

  it('leaves stock and journals untouched when the quarantine Warehouse is unavailable', async () => {
    const { orgId, claim, readClaim } = await sale();

    await withTenantTx(db, orgId, tx => tx.update(warehouses).set({ status: 'inactive' })
      .where(and(eq(warehouses.organizationId, orgId), eq(warehouses.warehouseType, 'quarantine_claim'))));
    const result = await claim();

    expect(result.status).toBe(409);
    expect(await readClaim()).toEqual([]);
    await assertTenantInvariants(db, orgId);
  });

  it('preserves Supplier RMA recovery after a stock Product becomes a service', async () => {
    const { orgId, reclassify, claim, readClaim } = await sale();

    expect((await reclassify()).status).toBe(200);
    expect((await claim()).status).toBe(201);
    expect(await readClaim()).toMatchObject([{ carryingCostMinor: 20000n, claimStatus: 'approved', quarantineLotId: expect.any(String) }]);
    await assertTenantInvariants(db, orgId);
  });

  it('records the defective unit even when the replacement cost rounds to zero', async () => {
    const { orgId, claim, replacement, readClaim } = await sale();
    const response = await claim(await replacement('0.01'), 0.3333);

    expect(response.status, await response.clone().text()).toBe(201);
    expect(await readClaim()).toMatchObject([{ carryingCostMinor: 6666n, journalEntryId: expect.any(String) }]);
    expect(await journalBalance(orgId, NOMINAL_CODES.COGS)).toBe(13334n);
    expect(await journalBalance(orgId, NOMINAL_CODES.QUARANTINE_STOCK)).toBe(6666n);
    await assertTenantInvariants(db, orgId);
  });

  it.each(['100', '300'])('values the defective unit independently of a replacement costing %s', async price => {
    const { orgId, invoiceId, claim, replacement, readClaim, request, supplierId, reclassify } = await sale();
    const response = await claim(await replacement(price));

    expect(response.status, await response.clone().text()).toBe(201);
    const [row] = await readClaim();

    expect(row).toMatchObject({ carryingCostMinor: 20000n, claimStatus: 'approved', approvedAmountMinor: 0n });
    const [layer] = await withTenantTx(db, orgId, tx => tx.select().from(inventoryCostLayers)
      .where(eq(inventoryCostLayers.lotId, row?.quarantineLotId ?? '')));
    const [invoice] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoices).where(eq(salesInvoices.id, invoiceId)));

    expect(layer).toMatchObject({ qtyRemainingBase: '1.0000', remainingCostMinor: 20000n });
    expect(invoice).toMatchObject({ creditedMinor: 0n, balanceDueMinor: 10000n });
    expect(await journalBalance(orgId, NOMINAL_CODES.COGS)).toBe(BigInt(price) * 100n);
    expect(await journalBalance(orgId, NOMINAL_CODES.QUARANTINE_STOCK)).toBe(20000n);
    await assertTenantInvariants(db, orgId, 'after swap');
    const rma = await request('claims/settle-rma', {
      supplierId, claimId: row?.id, outcome: 'supplier_credit', settledDate: today,
    });

    expect(rma.status).toBe(200);
    const [credit] = await withTenantTx(db, orgId, tx => tx.select().from(supplierBills).where(eq(supplierBills.docType, 'VC')));

    expect(credit?.totalMinor).toBe(20000n);
    expect(await journalBalance(orgId, NOMINAL_CODES.QUARANTINE_STOCK)).toBe(0n);
    expect((await reclassify()).status).toBe(200);
    const board = await request('inventory/shelf-warranty?q=spare-01');

    expect(board.status, await board.clone().text()).toBe(200);
    expect(await board.json()).toMatchObject({
      totalClaims: 1, claims: [{ id: row?.id, unitCost: 200, replacementLots: [{ lotCode: 'SPARE-01', qty: 1 }] }],
    });
    expect(await (await request('inventory/shelf-warranty?q=SPARE%2501')).json()).toMatchObject({ totalClaims: 0 });
    await assertTenantInvariants(db, orgId, 'after Supplier Credit');
  });
});
