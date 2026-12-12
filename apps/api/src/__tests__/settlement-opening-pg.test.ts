import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { invoiceUnitSlices, receiptUnitAllocations, salesInvoices, salesReceipts, supplierBills, supplierPayments, withTenantTx } from '@tezaccount/db';
import { bankAccountCode, reason, settlementShop } from './settlement-history.fixture.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop } from './workflow-shop.fixture.js';

const cutover = '2026-06-10';

async function opening(side: 'customer' | 'supplier') {
  const { orgId, request, customerId, supplierId, line } = await shop();
  const customer = side === 'customer';
  const result = await request('platform/import', {
    entityType: side + '_opening_balances', entryDate: cutover,
    csvText: `accountNumber,docNo,docDate,amount\n${customer ? 'CUS1' : 'SUP1'},OB-001,2026-06-01,100`,
  });

  expect(result.status, await result.clone().text()).toBe(201);
  const table = customer ? salesInvoices : supplierBills;
  const [document] = await withTenantTx(db, orgId, tx => tx.select({ id: table.id }).from(table)
    .where(eq(table.origin, 'opening_balance')));

  if (!document) {
    throw new Error('Missing opening document');
  }

  const slice = () => withTenantTx(db, orgId, tx => tx.select().from(invoiceUnitSlices)
    .where(eq(invoiceUnitSlices.documentId, document.id)));
  const settle = (paymentDate: string) => {
    const payment = { paymentDate, amountMajor: '60', bankAccountCode };

    return customer
      ? request('sales/tranches', { ...payment, customerId, invoiceId: document.id })
      : request('purchases/payments', { ...payment, supplierId, billId: document.id });
  };

  return { orgId, request, slice, settle, documentId: document.id, customerId, supplierId, line };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Opening balance settlements', () => {
  it.each(['customer', 'supplier'] as const)('holds untargeted %s cash before cutover as an advance', async side => {
    const { orgId, request, customerId, supplierId, slice } = await opening(side);
    const payment = { paymentDate: '2026-06-05', amountMajor: '50', bankAccountCode };
    const paid = side === 'customer'
      ? await request('sales/tranches', { customerId, ...payment, paymentMode: 'bank_transfer' })
      : await request('purchases/payments', { supplierId, ...payment });

    expect(paid.status, await paid.clone().text()).toBe(201);
    const table = side === 'customer' ? salesReceipts : supplierPayments;
    const cash = await withTenantTx(db, orgId, tx => tx.select({ advance: table.unallocatedMinor }).from(table));

    expect(cash).toEqual([{ advance: 5000n }]);
    expect(await slice()).toMatchObject([{ remainingAmountMinor: 10000n, remainingTxnMinor: 10000n }]);
    await assertTenantInvariants(db, orgId);
  });

  it.each(['customer', 'supplier'] as const)('skips a future opening when another %s document is available', async side => {
    const { orgId, request, slice, customerId, supplierId, line } = await opening(side);
    const purchase = await request('purchases/bills', {
      supplierId, billDate: '2026-06-02', lines: [{ productId: line.productId, qty: 1, unitCostMajor: '100' }],
    });

    expect(purchase.status).toBe(201);
    const { bill } = await purchase.json() as { bill: { id: string } };
    const payment = { paymentDate: '2026-06-05', amountMajor: '50', bankAccountCode };
    let target = bill.id;

    if (side === 'customer') {
      const sale = await request('sales/invoices', { customerId, invoiceDate: '2026-06-03', lines: [line] });

      expect(sale.status).toBe(201);
      target = (await sale.json() as { invoiceId: string }).invoiceId;
    }

    const paid = side === 'customer'
      ? await request('sales/tranches', { customerId, ...payment, paymentMode: 'bank_transfer' })
      : await request('purchases/payments', { supplierId, ...payment });

    expect(paid.status, await paid.clone().text()).toBe(201);
    expect(await slice()).toMatchObject([{ remainingAmountMinor: 10000n }]);
    const allocations = await withTenantTx(db, orgId, tx => tx.select().from(receiptUnitAllocations));

    expect(allocations).toMatchObject([{ documentId: target, allocatedAmountMinor: 5000n }]);
    await assertTenantInvariants(db, orgId);
  });

  it.each(['customer', 'supplier'] as const)('settles a historical %s document starting on cutover', async side => {
    const { orgId, slice, settle } = await opening(side);
    const before = await slice();
    const blocked = await settle('2026-06-05');

    expect(blocked.status, await blocked.clone().text()).toBe(400);
    expect(await blocked.json()).toMatchObject({ code: 'SETTLEMENT_BEFORE_OPENING' });
    expect(await slice()).toEqual(before);
    expect(await withTenantTx(db, orgId, tx => tx.select().from(receiptUnitAllocations))).toEqual([]);
    const accepted = await settle(cutover);

    expect(accepted.status, await accepted.clone().text()).toBe(201);
    expect(await slice()).toMatchObject([{ remainingAmountMinor: 4000n, remainingTxnMinor: 4000n }]);
    await assertTenantInvariants(db, orgId);
  });

  it.each(['current', 'legacy'])('restores both balances after voiding a %s opening receipt', async kind => {
    const { orgId, request, slice, settle, documentId } = await opening('customer');
    const response = await settle(cutover);

    expect(response.status, await response.clone().text()).toBe(201);
    const { receiptId } = await response.json() as { receiptId: string };

    if (kind === 'legacy') {
      /* Previous receipts changed only the base balance. */
      await withTenantTx(db, orgId, tx => tx.update(invoiceUnitSlices).set({ paidTxnMinor: 0n, remainingTxnMinor: 10000n })
        .where(eq(invoiceUnitSlices.documentId, documentId)));
    } else {
      expect(await slice()).toMatchObject([{
        paidAmountMinor: 6000n, paidTxnMinor: 6000n, remainingAmountMinor: 4000n, remainingTxnMinor: 4000n,
      }]);
    }

    const reversed = await request('sales/receipts/' + receiptId + '/void', { reason, voidDate: cutover });

    expect(reversed.status, await reversed.clone().text()).toBe(200);
    expect(await slice()).toMatchObject([{
      paidAmountMinor: 0n, paidTxnMinor: 0n, remainingAmountMinor: 10000n, remainingTxnMinor: 10000n,
    }]);
    await assertTenantInvariants(db, orgId);
  });

  it('keeps transaction amounts unset on a base-only Sales Invoice', async () => {
    const { orgId, invoice, receipt, reverse } = await settlementShop();
    const id = await invoice();
    const slice = () => withTenantTx(db, orgId, tx => tx.select().from(invoiceUnitSlices)
      .where(eq(invoiceUnitSlices.documentId, id)));
    const receiptId = await receipt(id, '60');
    const noTxn = { originalTxnMinor: 0n, remainingTxnMinor: 0n, paidTxnMinor: 0n };

    expect(await slice()).toMatchObject([{ ...noTxn, paidAmountMinor: 6000n, remainingAmountMinor: 94000n }]);
    await reverse(receiptId, 'SR');
    expect(await slice()).toMatchObject([{ ...noTxn, paidAmountMinor: 0n, remainingAmountMinor: 100000n }]);
    await assertTenantInvariants(db, orgId);
  });
});
