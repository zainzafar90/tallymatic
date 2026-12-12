import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { inventoryCostLayers, invoiceUnitSlices, salesInvoiceLines, stockLots, supplierBills, withTenantTx } from '@tezaccount/db';
import { reconcileOrganization } from '../modules/reconciliation/reconciliation.query.js';
import { bankAccountCode, reason, settlementShop } from './settlement-history.fixture.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, today } from './workflow-shop.fixture.js';

const balanced = { journals: false, receivables: false, payables: false, slices: false, stock: false, quarantine: false, unresolvedCredits: 0 };

describe.skipIf(!process.env.RUN_PG_TESTS)('Daily accounting reconciliation', () => {
  it('reconciles open Sales Credits, partial and complete offsets, advances and reversals', async () => {
    const { orgId, invoice, receipt, reverse, post, line, pay, snapshot } = await settlementShop();
    const invoiceId = await invoice();

    await receipt(invoiceId, '1000');
    const { credit } = await post<{ credit: { id: string } }>('sales/credits', {
      invoiceId, creditDate: today, restockType: 'good_stock', refundMode: 'credit_khata',
      lines: [{ productId: line.productId, qty: 0.4 }],
    });
    const targetInvoiceId = await invoice();

    for (const amountMajor of ['125', '275']) {
      await assertTenantInvariants(db, orgId);
      expect(await reconcileOrganization(db, orgId)).toEqual(balanced);
      await post('sales/credits/' + credit.id + '/offset', { offsetDate: today, targetInvoiceId, amountMajor });
    }

    await receipt(undefined, '20');
    await reverse(await pay('125'), 'VP');
    await assertTenantInvariants(db, orgId);

    const before = await snapshot();

    expect(await reconcileOrganization(db, orgId)).toEqual(balanced);
    expect(await snapshot()).toEqual(before);
  });

  it('separates Stock and Quarantine Stock even when opposite cost errors cancel', async () => {
    const { orgId, invoice, receipt, customerId, supplierId, post } = await settlementShop();
    const invoiceId = await invoice();

    await receipt(invoiceId, '1000');
    const [sold] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoiceLines));
    const { claimId } = await post<{ claimId: string }>('claims', {
      customerId, invoiceId, invoiceLineId: sold?.id, claimDate: today, qty: 1,
      resolution: 'invoice_credit', surplusMode: 'unit_customer_credit', reason,
    });
    const shiftCost = (delta: bigint) => withTenantTx(db, orgId, tx => tx.update(inventoryCostLayers).set({
      remainingCostMinor: sql`remaining_cost_minor + CASE WHEN source_type = 'CLM' THEN ${delta}::bigint ELSE ${-delta}::bigint END`,
    }));

    expect(await reconcileOrganization(db, orgId)).toEqual(balanced);
    await shiftCost(1n);
    expect(await reconcileOrganization(db, orgId)).toEqual({ ...balanced, stock: true, quarantine: true });
    await shiftCost(-1n);
    await post('claims/settle-rma', { claimId, supplierId, outcome: 'supplier_credit', settledDate: today });
    expect(await reconcileOrganization(db, orgId)).toEqual(balanced);
  });

  it('distinguishes refunds of unallocated receipts from refunded and offset Sales Credits', async () => {
    const { orgId, invoice, receipt, post, line } = await settlementShop();
    const invoiceId = await invoice();

    await receipt(invoiceId, '1000');
    const { credit } = await post<{ credit: { id: string } }>('sales/credits', {
      invoiceId, creditDate: today, restockType: 'good_stock', refundMode: 'credit_khata',
      lines: [{ productId: line.productId, qty: 0.5 }],
    });
    const receiptId = await receipt(undefined, '150');

    await post('sales/receipts/' + receiptId + '/refund', { refundDate: today, amountMajor: '200', bankAccountCode, reason });
    expect(await reconcileOrganization(db, orgId)).toEqual(balanced);
    await post('sales/credits/' + credit.id + '/offset', { offsetDate: today, targetInvoiceId: await invoice(), amountMajor: '450' });
    await assertTenantInvariants(db, orgId);
    expect(await reconcileOrganization(db, orgId)).toEqual(balanced);
  });

  it('includes unbilled dispatch cost and detects a Stock Lot quantity mismatch', async () => {
    const { orgId, customerId, line, post } = await settlementShop();
    const { order } = await post<{ order: { id: string } }>('sales/orders', { customerId, docDate: today, lines: [line] });
    const path = 'sales/orders/' + order.id;
    const setQuantity = (qtyRemainingBase: string) => withTenantTx(db, orgId, tx => tx.update(stockLots).set({ qtyRemainingBase }));

    await post(path + '/dispatch', { docDate: today });
    expect(await reconcileOrganization(db, orgId)).toEqual(balanced);
    await setQuantity('10.9999');
    expect(await reconcileOrganization(db, orgId)).toEqual({ ...balanced, stock: true });
    await setQuantity('11');
    await post(path + '/invoice', { invoiceDate: today, expectedVersion: 2 });
    expect(await reconcileOrganization(db, orgId)).toEqual(balanced);
  });

  it('detects mismatched Supplier Bills and Invoice Slices independently', async () => {
    const { orgId, billId, pay, invoice, supplierId, post } = await settlementShop();
    const invoiceId = await invoice();
    const supplierBalance = (balanceDueMinor: bigint) => withTenantTx(db, orgId, tx =>
      tx.update(supplierBills).set({ balanceDueMinor }).where(eq(supplierBills.id, billId)));
    const salesBalance = (remainingAmountMinor: bigint) => withTenantTx(db, orgId, tx =>
      tx.update(invoiceUnitSlices).set({ remainingAmountMinor }).where(eq(invoiceUnitSlices.documentId, invoiceId)));

    await pay('400');
    const { lc } = await post<{ lc: { id: string } }>('manufacturing/lcs', {
      supplierId, lcNumber: 'CHECK', currencyCode: 'USD', amountMajor: '2', exchangeRate: '280', openDate: today, maturityDate: today,
    });

    await post('manufacturing/lcs/' + lc.id + '/utilize', { date: today });
    expect(await reconcileOrganization(db, orgId)).toEqual(balanced);
    await supplierBalance(200001n);
    expect(await reconcileOrganization(db, orgId)).toEqual({ ...balanced, payables: true, slices: true });
    await supplierBalance(200000n);
    await salesBalance(99999n);
    expect(await reconcileOrganization(db, orgId)).toEqual({ ...balanced, slices: true });
    await salesBalance(100000n);
    expect(await reconcileOrganization(db, orgId)).toEqual(balanced);
  });

  it('detects a missing Journal line without modifying a posted Journal Entry', async () => {
    const { orgId, invoice } = await settlementShop();

    await invoice();
    await withTenantTx(db, orgId, async tx => {
      await tx.execute(sql`CREATE TEMP TABLE journal_lines ON COMMIT DROP AS SELECT * FROM public.journal_lines WHERE line_no > 1`);

      expect(await reconcileOrganization(tx, orgId)).toMatchObject({ journals: true });
    });
    expect(await reconcileOrganization(db, orgId)).toEqual(balanced);
  });

  it('uses historical post audits for missing consumption and detects an erased traced amount', async () => {
    const { orgId, invoice, post, line } = await settlementShop();
    const { credit } = await post<{ credit: { id: string } }>('sales/credits', {
      invoiceId: await invoice(), creditDate: today, restockType: 'good_stock', lines: [{ productId: line.productId, qty: 1 }],
    });

    await withTenantTx(db, orgId, async tx => {
      await tx.execute(sql`CREATE TEMP TABLE sales_invoices ON COMMIT DROP AS SELECT * FROM public.sales_invoices`);
      await tx.execute(sql`UPDATE pg_temp.sales_invoices SET credited_minor = 0 WHERE id = ${credit.id}`);
      expect(await reconcileOrganization(tx, orgId)).toEqual({ ...balanced, receivables: true });
      await tx.execute(sql`
        CREATE TEMP TABLE audit_logs ON COMMIT DROP AS
        SELECT organization_id, entity_id, entity_type, event_type, diff_json - 'sourceLines' AS diff_json FROM public.audit_logs
      `);
      expect(await reconcileOrganization(tx, orgId)).toEqual(balanced);
    });
  });

  it('keeps two legacy Sales Credits against the same partially paid Invoice unattributed', async () => {
    const { orgId, invoice, receipt, post, line } = await settlementShop();
    const invoiceId = await invoice();

    await receipt(invoiceId, '700');

    for (let i = 0; i < 2; i++) {
      await post('sales/credits', {
        invoiceId, creditDate: today, restockType: 'good_stock', refundMode: 'credit_khata',
        lines: [{ productId: line.productId, qty: 0.2 }],
      });
    }

    expect(await reconcileOrganization(db, orgId)).toEqual(balanced);
    await withTenantTx(db, orgId, async tx => {
      await tx.execute(sql`CREATE TEMP TABLE sales_invoices ON COMMIT DROP AS SELECT * FROM public.sales_invoices`);
      await tx.execute(sql`UPDATE pg_temp.sales_invoices SET credited_minor = 0 WHERE doc_type = 'SC'`);
      await tx.execute(sql`
        CREATE TEMP TABLE audit_logs ON COMMIT DROP AS SELECT * FROM public.audit_logs WHERE entity_type <> 'sales_credit'
      `);
      expect(await reconcileOrganization(tx, orgId)).toEqual({ ...balanced, unresolvedCredits: 2 });
      await tx.execute(sql`UPDATE pg_temp.sales_invoices SET balance_due_minor = 1 WHERE id = ${invoiceId}`);
      expect(await reconcileOrganization(tx, orgId)).toMatchObject({ receivables: true, unresolvedCredits: 2 });
    });
  });
});
