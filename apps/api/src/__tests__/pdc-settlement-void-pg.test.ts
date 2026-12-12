import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  journalEntries, postDatedCheques, salesInvoices, salesReceipts, supplierBills, supplierPayments, withTenantTx,
} from '@tezaccount/db';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Cleared Post-Dated Cheque settlements', () => {
  it.each(['PDCR', 'PDCP'])('prevents reversing the settlement for %s through its ordinary void endpoint', async direction => {
    const { request, orgId, customerId, supplierId, past, line } = await shop();
    const receivable = direction === 'PDCR';
    const settlement = receivable ? salesReceipts : supplierPayments;
    const document = receivable ? salesInvoices : supplierBills;
    const path = receivable ? 'sales/receipts/' : 'purchases/payments/';
    const bank = { amountMajor: '100', bankAccountCode: NOMINAL_CODES.CURRENT_BANK };
    const reason = { reason: 'Check settlement protection', voidDate: today };

    async function post<T>(route: string, data: object, key?: string) {
      const response = await request(route, data, key);

      expect(response.ok, await response.clone().text()).toBe(true);

      return await response.json() as T;
    }

    const { invoiceId } = await post<{ invoiceId: string }>('sales/invoices', { customerId, invoiceDate: past, lines: [line] });
    const { pdc } = await post<{ pdc: { id: string } }>('banking/pdcs', {
      ...bank, direction, partyId: receivable ? customerId : supplierId, issuingBankName: 'Bank',
      chequeNumber: 'TEST-01', chequeDate: today, depositDate: today,
    });
    const action = 'banking/pdcs/' + pdc.id + '/transition';
    const clear = { event: 'CLEAR', actionDate: today };
    const key = crypto.randomUUID();

    await post(action, { event: 'PRESENT' });

    const cleared = await post<{ pdc: { clearedSettlementId: string } }>(action, clear, key);
    const id = cleared.pdc.clearedSettlementId;

    expect(id).toBeTruthy();

    const snapshot = () => withTenantTx(db, orgId, async tx => {
      const [cheque] = await tx.select().from(postDatedCheques).where(eq(postDatedCheques.id, pdc.id));
      const [linked] = await tx.select({
        status: settlement.status, voidedBy: settlement.voidedByJournalId,
        ledgerStatus: journalEntries.status, reversedBy: journalEntries.reversedByEntryId,
      }).from(settlement).innerJoin(journalEntries, eq(journalEntries.id, settlement.journalEntryId))
        .where(eq(settlement.id, id));
      const [row] = await tx.select({ balance: document.balanceDueMinor }).from(document);

      return { cheque, linked, balance: row?.balance };
    });
    const before = await snapshot();

    expect(before).toMatchObject({
      cheque: { status: 'cleared', clearedSettlementId: id },
      linked: { status: 'posted', voidedBy: null, ledgerStatus: 'posted', reversedBy: null },
      balance: receivable ? 90000n : 230000n,
    });

    const blocked = await request(path + id + '/void', reason);

    expect.soft(blocked.status).toBe(409);
    expect.soft(await blocked.json()).toMatchObject({ code: 'CLEARED_PDC_SETTLEMENT' });
    expect.soft(await snapshot()).toEqual(before);
    expect(await post(action, clear, key)).toMatchObject({ replayed: true, pdc: { clearedSettlementId: id } });

    const payment = { ...bank, paymentMode: 'cheque', paymentDate: today, reference: 'TEST-01' };
    const ordinaryId = receivable
      ? (await post<{ receiptId: string }>('sales/tranches', { ...payment, customerId, invoiceId })).receiptId
      : (await post<{ payment: { id: string } }>('purchases/payments', { ...payment, supplierId })).payment.id;

    expect((await request(path + ordinaryId + '/void', reason)).status).toBe(200);
    expect(await snapshot()).toEqual(before);
    await assertTenantInvariants(db, orgId, 'after ordinary void');
  });
});
