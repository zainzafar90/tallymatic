import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  journalEntries, orgMemberPolicies, postDatedCheques, salesReceipts, supplierPayments, withTenantTx,
} from '@tezaccount/db';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { db, shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('PDC settlement date', () => {
  it.each(['PDCR', 'PDCP'])('checks the period for %s then posts only once on the chosen date', async direction => {
    const { request, orgId, customerId, supplierId, past, line } = await shop();
    const receivable = direction === 'PDCR';
    const settlement = receivable ? salesReceipts : supplierPayments;
    const date = receivable ? salesReceipts.receiptDate : supplierPayments.paymentDate;

    expect((await request('sales/invoices', { customerId, invoiceDate: past, lines: [line] })).status).toBe(201);

    const created = await request('banking/pdcs', {
      bankAccountCode: NOMINAL_CODES.CURRENT_BANK, amountMajor: '100', direction,
      partyId: receivable ? customerId : supplierId, issuingBankName: 'Test Bank',
      chequeNumber: 'PDC-01', chequeDate: past, depositDate: past,
    });
    const { pdc } = await created.json() as { pdc: { id: string } };
    const action = 'banking/pdcs/' + pdc.id + '/transition';
    const clear = { event: 'CLEAR', actionDate: past };
    const key = crypto.randomUUID();

    expect((await request(action, { event: 'PRESENT' })).status).toBe(200);
    const earlier = new Date(Date.parse(past) - 86400000).toISOString().slice(0, 10);
    const before = await request(action, { ...clear, actionDate: earlier }, key);

    expect(await before.json()).toMatchObject({ code: 'PDC_CLEAR_DATE' });
    const later = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);

    expect(await (await request(action, { ...clear, actionDate: later }, key)).json()).toMatchObject({ code: 'PDC_CLEAR_DATE' });
    await withTenantTx(db, orgId, tx => tx.update(orgMemberPolicies).set({ lockMode: 'fixed_date', fixedLockDate: past })
      .where(eq(orgMemberPolicies.organizationId, orgId)));

    const blocked = await request(action, clear, key);

    expect(await blocked.json()).toMatchObject({ code: 'PERIOD_LOCKED' });
    await withTenantTx(db, orgId, async tx => {
      const [cheque] = await tx.select().from(postDatedCheques).where(eq(postDatedCheques.id, pdc.id));

      expect(cheque).toMatchObject({ status: 'presented', clearedSettlementId: null });
      await tx.update(orgMemberPolicies).set({ lockMode: 'none', fixedLockDate: null }).where(eq(orgMemberPolicies.organizationId, orgId));
    });

    const response = await request(action, clear, key);

    expect(response.status, await response.clone().text()).toBe(200);
    expect(await (await request(action, clear, key)).json()).toMatchObject({ replayed: true });
    await withTenantTx(db, orgId, async tx => {
      const rows = await tx.select({ date, entry: journalEntries.entryDate }).from(settlement)
        .innerJoin(journalEntries, eq(journalEntries.id, settlement.journalEntryId)).where(eq(settlement.organizationId, orgId));

      expect(rows).toEqual([{ date: past, entry: past }]);
    });
  });
});
