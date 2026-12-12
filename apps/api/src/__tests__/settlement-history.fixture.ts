import { expect } from 'vitest';
import { journalEntries, salesInvoices, supplierBills, withTenantTx } from '@tezaccount/db';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { db, shop, today } from './workflow-shop.fixture.js';

export const bankAccountCode = NOMINAL_CODES.CURRENT_BANK;
export const reason = 'Replace incorrect settlement';

export async function settlementShop() {
  const fixture = await shop();
  const { orgId, supplierId, past, request, line } = fixture;
  const [bill] = await withTenantTx(db, orgId, tx => tx.select().from(supplierBills));

  if (!bill) {
    throw new Error('Missing Supplier Bill');
  }

  const billId = bill.id;
  const middle = new Date(Date.parse(past) + 2 * 86400000).toISOString().slice(0, 10);

  async function post<T>(path: string, body: object) {
    const response = await request(path, body);

    expect(response.ok, await response.clone().text()).toBe(true);

    return await response.json() as T;
  }

  const { customer } = await post<{ customer: { id: string } }>('masters/customers', {
    businessName: 'Dual Party', termDays: 30, linkedSupplierId: supplierId,
  });
  const customerId = customer.id;
  const invoice = async () => (await post<{ invoiceId: string }>('sales/invoices', {
    customerId, invoiceDate: past, lines: [line],
  })).invoiceId;
  const receipt = async (invoiceId: string | undefined, amountMajor: string, paymentDate = past) => (await post<{ receiptId: string }>('sales/tranches', {
    customerId, invoiceId, amountMajor, paymentDate, paymentMode: 'bank_transfer', bankAccountCode, holdAsAdvance: !invoiceId,
  })).receiptId;
  const pay = async (amountMajor: string, paymentDate = past) => (await post<{ payment: { id: string } }>('purchases/payments', {
    supplierId, billId, amountMajor, paymentDate, bankAccountCode,
  })).payment.id;
  const reverse = (id: string, type: 'SR' | 'VP', voidDate = today) =>
    post((type === 'SR' ? 'sales/receipts/' : 'purchases/payments/') + id + '/void', { reason, voidDate });
  const snapshot = () => withTenantTx(db, orgId, async tx => ({
    journals: await tx.select({ id: journalEntries.id }).from(journalEntries).orderBy(journalEntries.id),
    invoices: await tx.select().from(salesInvoices).orderBy(salesInvoices.id),
    bills: await tx.select().from(supplierBills).orderBy(supplierBills.id),
  }));

  async function checkDates(run: (date: string) => Response | Promise<Response>, code = 'SETTLEMENT_BALANCE_UNAVAILABLE') {
    const before = await snapshot();
    const blocked = await run(middle);

    expect(blocked.status, await blocked.clone().text()).toBe(409);
    expect(await blocked.json()).toMatchObject({ code });
    expect(await snapshot()).toEqual(before);

    const sameDay = await run(today);

    expect(sameDay.ok, await sameDay.clone().text()).toBe(true);
  }

  async function checkCheque(direction: 'PDCR' | 'PDCP', amountMajor: string) {
    const { pdc } = await post<{ pdc: { id: string } }>('banking/pdcs', {
      direction, amountMajor, bankAccountCode, partyId: direction === 'PDCR' ? customerId : supplierId,
      chequeDate: past, depositDate: past, issuingBankName: 'Bank', chequeNumber: 'P-1',
    });
    const action = 'banking/pdcs/' + pdc.id + '/transition';

    await post(action, { event: 'PRESENT', actionDate: past });
    const cleared = await post<{ pdc: { clearedSettlementId: string } }>(action, { event: 'CLEAR', actionDate: middle });

    return cleared.pdc.clearedSettlementId;
  }

  return { ...fixture, billId, customerId, middle, invoice, receipt, pay, reverse, post, checkDates, checkCheque, snapshot };
}
