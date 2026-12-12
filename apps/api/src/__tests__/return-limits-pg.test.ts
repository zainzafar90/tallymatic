import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  accounts, claims, journalLines, salesInvoiceLines, salesInvoices, stockLots, withTenantTx,
} from '@tezaccount/db';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop } from './workflow-shop.fixture.js';

async function soldLine(kind: 'plain' | 'serialized' | 'discounted' = 'plain') {
  const { line, customerId, request, past, supplierId, orgId } = await shop();
  const serialNumber = kind === 'serialized' ? 'UNIT-A' : undefined;

  if (serialNumber) {
    const response = await request('masters/products', {
      code: 'SN', name: 'Serialized Display', productType: 'stock', salePriceMajor: '100', purchaseCostMajor: '20',
      defaultCustomerWarrantyDays: 30, warrantyCapPolicy: 'sale_relative', trackSerials: true,
    });

    expect(response.status).toBe(201);
    const { product } = await response.json() as { product: { id: string } };

    line.productId = product.id;
    const bill = await request('purchases/bills', {
      supplierId, billDate: past, lines: [{ productId: product.id, qty: 1, unitCostMajor: '20', serialNumber, supplierWarrantyDays: 90 }],
    });

    expect(bill.status).toBe(201);
  }

  const { productId } = line;
  const pricing = kind === 'discounted' ? { qty: 3, unitPriceMajor: '37.04', discountPct: 10 } : { qty: 2, unitPriceMajor: '50' };
  const sale = await request('sales/invoices', {
    customerId, invoiceDate: past, lines: [{ productId, serialNumber, ...serialNumber ? { qty: 1, unitPriceMajor: '100' } : pricing }],
  });

  expect(sale.status, await sale.clone().text()).toBe(201);
  const { invoiceId } = await sale.json() as { invoiceId: string };
  const [sold] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.invoiceId, invoiceId)));
  const credit = (...quantities: number[]) => request('sales/credits', {
    invoiceId, creditDate: past, restockType: 'good_stock', lines: quantities.map(qty => ({ productId, qty })),
  });
  const claim = (changes: object = {}) => request('claims', {
    customerId, invoiceId, invoiceLineId: sold?.id, claimDate: past, qty: 1, resolution: 'invoice_credit',
    reason: 'Faulty display', surplusMode: 'cash_refund', ...changes,
  });

  return { request, orgId, invoiceId, claim, credit, past };
}

async function rejected(response: Response, code: string) {
  expect(response.status, await response.clone().text()).toBe(400);
  expect(await response.json()).toMatchObject({ code });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Sales Credit and Claim limits', () => {
  it('keeps an unrelated cash balance intact after a return on an unpaid Sales Invoice', async () => {
    const { request, orgId, invoiceId, claim, credit, past } = await soldLine();
    const funding = await request('banking/vouchers', {
      docType: 'ER', voucherDate: past, bankAccountCode: NOMINAL_CODES.CASH_ON_HAND,
      offsetAccountCode: NOMINAL_CODES.SALES_INCOME, amountMajor: '100', memo: 'Unrelated till funding',
    });

    expect(funding.status).toBe(201);
    expect((await credit(1)).status).toBe(201);
    await rejected(await claim({ approvedAmountMinor: '10000' }), 'CLAIM_AMOUNT_EXCEEDED');
    await withTenantTx(db, orgId, async tx => {
      const [invoice] = await tx.select().from(salesInvoices).where(eq(salesInvoices.id, invoiceId));
      const cash = await tx.select({ credit: journalLines.creditBaseMinor }).from(journalLines)
        .innerJoin(accounts, eq(accounts.id, journalLines.accountId)).where(eq(accounts.code, NOMINAL_CODES.CASH_ON_HAND));

      expect(invoice).toMatchObject({ paidMinor: 0n, balanceDueMinor: 5000n, creditedMinor: 5000n });
      expect(cash).toEqual([{ credit: 0n }]);
      expect(await tx.select().from(claims)).toHaveLength(0);
    });
    expect((await claim()).status).toBe(201);
    await assertTenantInvariants(db, orgId, 'Sales Credit before Claim');
  });

  it('limits the first Claim and preserves the rounded remainder across mixed returns', async () => {
    const { orgId, invoiceId, claim, credit } = await soldLine('discounted');

    await rejected(await claim({ approvedAmountMajor: '33.35' }), 'CLAIM_AMOUNT_EXCEEDED');
    expect((await claim({ approvedAmountMajor: '33.34' })).status).toBe(201);
    expect(await (await credit(1)).json()).toMatchObject({ credit: { total: 33.33 } });
    expect((await claim()).status).toBe(201);
    const [invoice] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoices).where(eq(salesInvoices.id, invoiceId)));

    expect(invoice).toMatchObject({ totalMinor: 10001n, creditedMinor: 10001n, balanceDueMinor: 0n });
    await assertTenantInvariants(db, orgId, 'Claim before Sales Credit');
  });

  it('blocks both remedies when a legacy Claim consumed the whole line value', async () => {
    const { claim, credit, invoiceId, orgId } = await soldLine();

    expect((await claim()).status).toBe(201);
    /* Simulate an oversized pre-fix approval. */
    await withTenantTx(db, orgId, tx => tx.update(claims)
      .set({ approvedAmountMinor: 10000n }).where(eq(claims.sourceInvoiceId, invoiceId)));
    await rejected(await credit(1), 'EXCESS_RETURN_AMOUNT');
    await rejected(await claim(), 'CLAIM_AMOUNT_EXCEEDED');
    const credits = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoices).where(eq(salesInvoices.docType, 'SC')));

    expect(credits).toHaveLength(0);
  });

  it('serializes concurrent remedies against the last fractional quantity of a non-serialized line', async () => {
    const { claim, credit, orgId } = await soldLine();

    expect((await claim({ qty: 1.5, resolution: 'partial_allowance', approvedAmountMinor: '1000' })).status).toBe(201);
    await rejected(await claim({ qty: 0.5, approvedAmountMajor: '25.01' }), 'CLAIM_AMOUNT_EXCEEDED');
    const outcomes = await Promise.all([claim({ qty: 0.5 }), credit(0.5)]);

    expect(outcomes.map(response => response.status).sort()).toEqual([201, 400]);
    await assertTenantInvariants(db, orgId, 'last fractional quantity');
  });

  it('rejects each fractional serial input before rounding or aggregation and allows a whole return', async () => {
    const { orgId, claim, credit } = await soldLine('serialized');

    await rejected(await claim({ qty: 0.5, resolution: 'partial_allowance', approvedAmountMinor: '1000' }), 'INVALID_SERIAL_QUANTITY');
    await rejected(await claim({ qty: 0.99999 }), 'INVALID_SERIAL_QUANTITY');
    await rejected(await credit(0.5), 'INVALID_SERIAL_QUANTITY');
    await rejected(await credit(0.5, 0.5), 'INVALID_SERIAL_QUANTITY');
    expect((await credit(1)).status).toBe(201);
    const lots = await withTenantTx(db, orgId, tx => tx.select().from(stockLots).where(eq(stockLots.sourceDocType, 'SC')));

    expect(lots).toMatchObject([{ serialNumber: 'UNIT-A', qtyRemainingBase: '1.0000' }]);
    await assertTenantInvariants(db, orgId, 'whole serial return');
  });

  it('accepts a Partial Allowance for one whole serialized unit', async () => {
    const { orgId, claim, credit } = await soldLine('serialized');

    expect((await claim({ resolution: 'partial_allowance', approvedAmountMinor: '1000' })).status).toBe(201);
    await rejected(await credit(1), 'EXCESS_RETURN_QTY');
    await assertTenantInvariants(db, orgId, 'whole serial allowance');
  });
});
