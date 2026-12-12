import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  accounts, claims, invoiceUnitSlices, journalEntries, journalLines, salesInvoiceLines, salesInvoices,
  salesReceipts, stockLots, supplierBills, warehouses, withTenantTx,
} from '@tezaccount/db';
import { toMinor } from '@tezaccount/shared';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const outcomes = ['supplier_replacement', 'supplier_credit', 'written_off'] as const;
const remedies = [
  { paid: 100000n, resolution: 'invoice_credit', surplusMode: 'cash_refund', approved: 100000n, applied: 0n, cash: 100000n },
  { paid: 60000n, resolution: 'invoice_credit', surplusMode: 'cash_refund', approved: 100000n, applied: 40000n, cash: 60000n },
  { paid: 100000n, resolution: 'invoice_credit', surplusMode: 'unit_customer_credit', approved: 100000n, applied: 0n, cash: 0n },
  { paid: 60000n, resolution: 'invoice_credit', surplusMode: 'unit_customer_credit', approved: 100000n, applied: 40000n, cash: 0n },
  { paid: 100000n, resolution: 'partial_allowance', surplusMode: 'unit_customer_credit', approved: 25025n, applied: 0n, cash: 0n },
  { paid: 100000n, resolution: 'partial_allowance', surplusMode: 'cash_refund', approved: 25025n, applied: 0n, cash: 25025n },
  { paid: 60000n, resolution: 'partial_allowance', surplusMode: 'unit_customer_credit', approved: 25025n, applied: 25025n, cash: 0n },
  { paid: 60000n, resolution: 'partial_allowance', surplusMode: 'unit_customer_credit', approved: 62525n, applied: 40000n, cash: 0n },
  { paid: 60000n, resolution: 'partial_allowance', surplusMode: 'cash_refund', approved: 62525n, applied: 40000n, cash: 22525n },
  { paid: 100000n, resolution: 'direct_swap', surplusMode: undefined, approved: 0n, applied: 0n, cash: 0n },
  { paid: 60000n, resolution: 'direct_swap', surplusMode: undefined, approved: 0n, applied: 0n, cash: 0n },
] as const;
const cases = remedies.flatMap(remedy => {
  const applicable = remedy.resolution === 'partial_allowance' ? [null] : outcomes;

  return applicable.map(outcome => ({ ...remedy, outcome }));
});

async function snapshot(orgId: string) {
  return withTenantTx(db, orgId, async tx => {
    const [invoice] = await tx.select().from(salesInvoices);
    const [slice] = await tx.select().from(invoiceUnitSlices).where(eq(invoiceUnitSlices.documentType, 'SI'));
    const allClaims = await tx.select().from(claims);
    const journals = await tx.select().from(journalEntries).where(eq(journalEntries.voucherType, 'CLM'));
    const credits = await tx.select().from(supplierBills).where(eq(supplierBills.docType, 'VC'));
    const lots = await tx.select({ id: stockLots.id, qty: stockLots.qtyRemainingBase, warehouse: warehouses.warehouseType })
      .from(stockLots).innerJoin(warehouses, eq(warehouses.id, stockLots.warehouseId));
    const entries = await tx.select({
      code: accounts.code, debit: journalLines.debitBaseMinor, credit: journalLines.creditBaseMinor,
    }).from(journalLines).innerJoin(accounts, eq(accounts.id, journalLines.accountId));
    const balance = (code: string) => entries.filter(row => row.code === code).reduce((sum, row) => sum + row.debit - row.credit, 0n);
    const stock = (warehouse: string) => lots.filter(row => row.warehouse === warehouse).reduce((sum, row) => sum + toMinor(row.qty, 4), 0n);

    return { invoice, slice, allClaims, journals, credits, lots, balance, stock };
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Claim remedies and independent Supplier RMA outcomes', () => {
  it.each(cases)('$resolution paid=$paid approved=$approved surplus=$surplusMode outcome=$outcome', async scenario => {
    const { paid, resolution, surplusMode, approved, applied, cash, outcome } = scenario;
    const { orgId, request, customerId, supplierId, line } = await shop();
    const sale = await request('sales/invoices', {
      customerId, invoiceDate: today, lines: [line],
      inlineReceipt: { amountMajor: paid === 100000n ? '1000' : '600', paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND },
    });

    expect(sale.status, await sale.clone().text()).toBe(201);
    const { invoiceId } = await sale.json() as { invoiceId: string };
    const [sold] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.invoiceId, invoiceId)));
    const payload = {
      customerId, invoiceId, invoiceLineId: sold?.id, claimDate: today, qty: 1, resolution, surplusMode,
      approvedAmountMinor: resolution === 'partial_allowance' ? approved.toString() : undefined, reason: 'Faulty display',
    };
    const key = crypto.randomUUID();
    const initial = await snapshot(orgId);

    expect(initial.invoice).toMatchObject({ paidMinor: paid, balanceDueMinor: 100000n - paid });
    expect(initial.stock('standard')).toBe(110000n);
    await assertTenantInvariants(db, orgId, 'before Claim');
    const logged = await request('claims', payload, key);

    expect(logged.status, await logged.clone().text()).toBe(201);
    const { claimId } = await logged.json() as { claimId: string };

    expect(await (await request('claims', payload, key)).json()).toMatchObject({ claimId, replayed: true });
    expect((await request('claims', { ...payload, reason: 'Changed' }, key)).status).toBe(409);
    expect(await (await request('claims', payload)).json()).toMatchObject({ code: 'CLAIM_QTY_EXCEEDED' });
    expect(await (await request('sales/returnable-lines?invoiceId=' + invoiceId)).json()).toMatchObject({ lines: [] });

    const remaining = 100000n - paid - applied;
    const customerCredit = approved - applied - cash;
    const standard = resolution === 'direct_swap' ? 10n : 11n;
    const before = await snapshot(orgId);
    const claim = before.allClaims[0];

    expect(before.allClaims).toHaveLength(1);
    expect(claim).toMatchObject({
      id: claimId, resolution, businessUnitId: sold?.businessUnitId, supplierId, approvedAmountMinor: approved,
      customerCreditLeftoverMinor: customerCredit, cashRefundMinor: cash,
      claimStatus: outcome ? 'approved' : 'settled', supplierRmaOutcome: null, carryingCostMinor: 20000n,
    });
    expect(before.invoice).toMatchObject({
      paidMinor: paid, creditedMinor: approved, balanceDueMinor: remaining, status: remaining > 0n ? 'partially_paid' : 'paid',
    });
    expect(before.slice).toMatchObject({
      businessUnitId: sold?.businessUnitId, originalAmountMinor: 100000n, paidAmountMinor: paid,
      creditedAmountMinor: applied, remainingAmountMinor: remaining,
    });
    expect(before.balance(NOMINAL_CODES.CASH_ON_HAND)).toBe(paid - cash);
    expect(before.balance(NOMINAL_CODES.DEBTORS)).toBe(100000n - paid - approved + cash);
    expect(before.balance(NOMINAL_CODES.SALES_RETURNS)).toBe(approved);
    expect(before.balance(NOMINAL_CODES.STOCK)).toBe(standard * 20000n);
    expect(before.stock('standard')).toBe(standard * 10000n);
    expect(before.stock('quarantine_claim')).toBe(outcome ? 10000n : 0n);
    expect(before.balance(NOMINAL_CODES.QUARANTINE_STOCK)).toBe(outcome ? 20000n : 0n);
    expect(before.journals).toHaveLength(1);
    await assertTenantInvariants(db, orgId, 'after Claim');

    const settle = { claimId, supplierId, outcome: outcome ?? 'written_off', settledDate: today };
    const rmaKey = crypto.randomUUID();

    if (outcome) {
      expect(before.lots.find(lot => lot.id === claim?.quarantineLotId)).toMatchObject({ warehouse: 'quarantine_claim', qty: '1.0000' });
      const response = await request('claims/settle-rma', settle, rmaKey);

      expect(response.status, await response.clone().text()).toBe(200);
      expect(await (await request('claims/settle-rma', settle, rmaKey)).json()).toMatchObject({ replayed: true });
    } else {
      expect(claim?.quarantineLotId).toBeNull();
    }

    expect((await request('claims/settle-rma', settle)).status).toBe(409);
    const after = await snapshot(orgId);
    const finalStock = standard + (outcome === 'supplier_replacement' ? 1n : 0n);

    expect(after.allClaims).toHaveLength(1);
    expect(after.allClaims[0]).toMatchObject({
      id: claimId, resolution, claimStatus: 'settled', supplierRmaOutcome: outcome,
      customerCreditLeftoverMinor: customerCredit, cashRefundMinor: cash, approvedAmountMinor: approved,
    });
    expect(after.balance(NOMINAL_CODES.DEBTORS)).toBe(remaining - customerCredit);
    expect(after.balance(NOMINAL_CODES.CASH_ON_HAND)).toBe(paid - cash);
    expect(after.invoice).toEqual(before.invoice);
    expect(after.slice).toEqual(before.slice);
    expect(after.stock('standard')).toBe(finalStock * 10000n);
    expect(after.stock('quarantine_claim')).toBe(0n);
    expect(after.balance(NOMINAL_CODES.STOCK)).toBe(finalStock * 20000n);
    expect(after.balance(NOMINAL_CODES.QUARANTINE_STOCK)).toBe(0n);
    expect(after.balance(NOMINAL_CODES.WARRANTY_EXPENSE)).toBe(outcome === 'written_off' ? 20000n : 0n);
    expect(after.balance(NOMINAL_CODES.TRADE_CREDITORS)).toBe(outcome === 'supplier_credit' ? -220000n : -240000n);
    expect(after.credits).toHaveLength(outcome === 'supplier_credit' ? 1 : 0);

    if (outcome === 'supplier_credit') {
      expect(after.credits[0]).toMatchObject({ supplierId, reference: claim?.claimNumber, balanceDueMinor: 20000n });
    }

    expect(after.journals).toHaveLength(outcome ? 2 : 1);

    for (const journal of after.journals) {
      const reverse = await request('accounting/journals/' + journal.id + '/reverse', { reversalDate: today, reason: 'Correction' });

      expect(reverse.status).toBe(409);
      expect(await reverse.json()).toMatchObject({ code: 'SUBLEDGER_REVERSAL_BLOCKED' });
    }

    const correction = { voidDate: today, reason: 'Correction' };
    const voidInvoice = () => request('sales/invoices/' + invoiceId + '/void', correction);

    expect(await (await voidInvoice()).json()).toMatchObject({ code: 'INVOICE_HAS_SETTLEMENTS' });

    if (resolution === 'direct_swap') {
      const [receipt] = await withTenantTx(db, orgId, tx => tx.select().from(salesReceipts));

      expect((await request('sales/receipts/' + receipt?.id + '/void', correction)).status).toBe(200);
      expect(await (await voidInvoice()).json()).toMatchObject({ code: 'INVOICE_HAS_CLAIMS' });
      expect((await snapshot(orgId)).invoice).toMatchObject({ paidMinor: 0n, balanceDueMinor: 100000n, status: 'approved' });
    }

    await assertTenantInvariants(db, orgId, 'after remedy and reversal checks');
  });
});
