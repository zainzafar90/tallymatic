import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  accounts, journalLines, receiptUnitAllocations, salesInvoices, salesReceipts, supplierBills, supplierPayments, withTenantTx,
} from '@tezaccount/db';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const bankAccountCode = NOMINAL_CODES.CURRENT_BANK;

async function setup() {
  const fixture = await shop();
  const { customerId, supplierId, request, past, line, orgId } = fixture;

  async function post<T>(path: string, data: object) {
    const response = await request(path, data);

    expect(response.ok, await response.clone().text()).toBe(true);

    return await response.json() as T;
  }

  async function clear(direction: 'PDCR' | 'PDCP', amountMajor: string) {
    const { pdc } = await post<{ pdc: { id: string } }>('banking/pdcs', {
      direction, amountMajor, bankAccountCode, partyId: direction === 'PDCR' ? customerId : supplierId,
      chequeDate: past, depositDate: past, issuingBankName: 'Bank', chequeNumber: 'PDC-01',
    });
    const action = 'banking/pdcs/' + pdc.id + '/transition';

    await post(action, { event: 'PRESENT', actionDate: past });

    const result = await post<{ pdc: { clearedSettlementId: string } }>(action, { event: 'CLEAR', actionDate: past });

    return result.pdc.clearedSettlementId;
  }

  const invoice = (invoiceDate: string) => post<{ invoiceId: string }>('sales/invoices', { customerId, invoiceDate, lines: [line] });
  const bill = () => post<{ bill: { id: string } }>('purchases/bills', {
    supplierId, billDate: today, lines: [{ productId: line.productId, qty: 1, unitCostMajor: '200' }],
  });
  const allocated = (id: string) => withTenantTx(db, orgId, tx => tx.select({
    id: receiptUnitAllocations.documentId, amount: receiptUnitAllocations.allocatedAmountMinor,
  }).from(receiptUnitAllocations).where(eq(receiptUnitAllocations.settlementId, id)));

  return { ...fixture, clear, invoice, bill, allocated, post };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Settlement dates', () => {
  it('applies a cleared Customer PDC only to Sales Invoices issued by the clearing date', async () => {
    const { orgId, invoice, clear, past, allocated } = await setup();
    const first = await invoice(past);
    const later = await invoice(today);
    const receiptId = await clear('PDCR', '1200');
    const [receipt] = await withTenantTx(db, orgId, tx => tx.select().from(salesReceipts).where(eq(salesReceipts.id, receiptId)));
    const [open] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoices).where(eq(salesInvoices.id, later.invoiceId)));

    expect.soft(await allocated(receiptId)).toEqual([{ id: first.invoiceId, amount: 100000n }]);
    expect.soft(receipt?.unallocatedMinor).toBe(20000n);
    expect(open?.balanceDueMinor).toBe(100000n);
    await assertTenantInvariants(db, orgId);
  });

  it.each(['PDCP', 'VP'])('keeps excess %s unallocated when only later Supplier Bills remain', async kind => {
    const { orgId, clear, bill, past, supplierId, post, allocated } = await setup();
    const { bill: later } = await bill();
    const paymentId = kind === 'PDCP'
      ? await clear('PDCP', '2500')
      : (await post<{ payment: { id: string } }>('purchases/payments', { supplierId, bankAccountCode, amountMajor: '2500', paymentDate: past })).payment.id;
    const [payment] = await withTenantTx(db, orgId, tx => tx.select().from(supplierPayments).where(eq(supplierPayments.id, paymentId)));
    const [open] = await withTenantTx(db, orgId, tx => tx.select().from(supplierBills).where(eq(supplierBills.id, later.id)));

    expect.soft(await allocated(paymentId)).toMatchObject([{ amount: 240000n }]);
    expect.soft(payment).toMatchObject({ unallocatedMinor: 10000n, unallocatedTxnMinor: 10000n });
    expect(open?.balanceDueMinor).toBe(20000n);
    await assertTenantInvariants(db, orgId);
  });

  it('rejects a Supplier Payment specifically assigned to a later Supplier Bill', async () => {
    const { orgId, supplierId, past, bill, request, allocated, post } = await setup();
    const { bill: later } = await bill();
    const payment = { supplierId, billId: later.id, bankAccountCode, amountMajor: '100' };
    const response = await request('purchases/payments', { ...payment, paymentDate: past });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'PAYMENT_DATE_BEFORE_BILL' });
    expect(await withTenantTx(db, orgId, tx => tx.select().from(supplierPayments))).toEqual([]);

    const paid = await post<{ payment: { id: string } }>('purchases/payments', { ...payment, paymentDate: today });

    expect(await allocated(paid.payment.id)).toEqual([{ id: later.id, amount: 10000n }]);
    await assertTenantInvariants(db, orgId);
  });

  it.each(['explicit', 'automatic'])('allows %s PDC advance allocation only from the Sales Invoice date onward', async mode => {
    const { orgId, invoice, clear, past, allocated, request } = await setup();
    const id = await clear('PDCR', '100');
    const { invoiceId } = await invoice(today);
    const allocate = (allocationDate: string) => request('sales/receipts/' + id + '/allocate', {
      allocationDate, invoiceAllocations: mode === 'explicit' ? [{ invoiceId, amountMajor: '100' }] : undefined,
    });

    const rejected = await allocate(past);

    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toMatchObject({ code: mode === 'explicit' ? 'INVALID_ALLOCATION_DATE' : 'NO_OPEN_INVOICES' });
    expect(await allocated(id)).toEqual([]);
    expect((await allocate(today)).status).toBe(201);
    expect(await allocated(id)).toEqual([{ id: invoiceId, amount: 10000n }]);
    await assertTenantInvariants(db, orgId);
  });

  it('keeps an unapplied Sales Credit separate from the PDC receipt', async () => {
    const { orgId, customerId, invoice, past, line, post, clear, allocated } = await setup();
    const { invoiceId } = await invoice(past);

    const original = await post<{ receiptId: string }>('sales/tranches', {
      customerId, invoiceId, bankAccountCode, amountMajor: '1000', paymentDate: past, paymentMode: 'bank_transfer',
    });
    const { credit } = await post<{ credit: { id: string } }>('sales/credits', {
      invoiceId, creditDate: past, refundMode: 'credit_khata', restockType: 'good_stock', lines: [{ productId: line.productId, qty: 1 }],
    });
    const open = await invoice(past);
    const receiptId = await clear('PDCR', '1000');
    const [sc] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoices).where(eq(salesInvoices.id, credit.id)));
    const debtors = await withTenantTx(db, orgId, tx => tx.select({
      debit: journalLines.debitBaseMinor, credit: journalLines.creditBaseMinor,
    }).from(journalLines).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).where(eq(accounts.code, NOMINAL_CODES.DEBTORS)));

    expect(await allocated(receiptId)).toEqual([{ id: open.invoiceId, amount: 100000n }]);
    expect(sc).toMatchObject({ docType: 'SC', creditedMinor: 0n, balanceDueMinor: 0n });
    expect(debtors.reduce((sum, row) => sum + row.debit - row.credit, 0n)).toBe(-100000n);
    await post('sales/receipts/' + original.receiptId + '/refund', {
      refundDate: today, amountMajor: '1000', bankAccountCode, reason: 'Refund remaining Sales Credit',
    });

    const [refunded] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoices).where(eq(salesInvoices.id, credit.id)));

    expect(refunded?.creditedMinor).toBe(100000n);
    await assertTenantInvariants(db, orgId);
  });
});
