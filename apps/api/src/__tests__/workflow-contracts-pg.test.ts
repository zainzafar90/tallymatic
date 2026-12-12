import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  claims, fulfillmentNotes, priceLists, salesInvoices, salesOrders, salesReceipts, supplierBills, withTenantTx,
} from '@tezaccount/db';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Cross-screen workflow contracts', () => {
  it('filters exhausted Claims before LIMIT, keeps the Supplier RMA open and preserves the Customer remedy', async () => {
    const { request, orgId, customerId, line, past, supplierId } = await shop();
    const inv = await request('sales/invoices', {
      customerId, invoiceDate: past, lines: Array.from({ length: 3 }, () => ({ ...line, customerWarrantyDaysOverride: 1 })),
    });
    const { invoiceId } = await inv.json() as { invoiceId: string };
    const lookup = async (limit: number) => {
      const res = await request(`sales/returnable-lines?invoiceId=${invoiceId}&limit=${limit}`);

      return (await res.json() as { lines: { lineId: string }[] }).lines;
    };
    const lines = await lookup(3);
    const matching = await request('sales/returnable-lines?invoiceId=' + invoiceId + '&lineId=' + lines[2]?.lineId);

    expect((await matching.json() as { lines: object[] }).lines).toHaveLength(1);

    expect(lines).toHaveLength(3);

    for (const { lineId } of lines.slice(0, 2)) {
      const payload = {
        customerId, invoiceId, invoiceLineId: lineId, claimDate: today, qty: 1, resolution: 'invoice_credit',
        reason: 'Faulty display', notes: 'Original note', surplusMode: 'unit_customer_credit',
      };
      const denied = await request('claims', payload);

      expect(denied.status).toBe(400);
      expect((await request('claims', { ...payload, managerOverrideExpired: true })).status).toBe(201);
    }

    expect((await lookup(1))[0]?.lineId).toBe(lines[2]?.lineId);
    await assertTenantInvariants(db, orgId, 'open supplier recovery');

    const board = await request('inventory/shelf-warranty?limit=10');
    const { claims: rows } = await board.json() as { claims: { id: string; supplierRmaStatus: string }[] };

    expect(rows.map(c => c.supplierRmaStatus)).toEqual(['open_with_supplier', 'open_with_supplier']);

    const claimId = rows[0]?.id ?? '';
    const payload = { claimId, supplierId, settledDate: today, outcome: 'supplier_replacement', notes: 'Replacement received' };
    const key = crypto.randomUUID();
    const [a, b] = await Promise.all([request('claims/settle-rma', payload, key), request('claims/settle-rma', payload, key)]);

    expect([a.status, b.status]).toEqual([200, 200]);
    expect((await request('claims/settle-rma', payload)).status).toBe(409);

    const [stored] = await withTenantTx(db, orgId, tx => tx.select().from(claims).where(eq(claims.id, claimId)));

    expect(stored).toMatchObject({ resolution: 'invoice_credit', supplierRmaOutcome: 'supplier_replacement', claimStatus: 'settled' });
    expect(stored?.notes).toContain('Original note');
    expect(stored?.notes).toContain('Replacement received');
    await assertTenantInvariants(db, orgId, 'one settled, one still open');
  });

  it.each(['supplier_credit', 'written_off'])('keeps the Customer remedy intact after %s', async outcome => {
    const { request, orgId, customerId, line, supplierId } = await shop();
    const res = await request('sales/invoices', { customerId, invoiceDate: today, lines: [line] });
    const { invoiceId } = await res.json() as { invoiceId: string };
    const detail = await request('sales/invoices/' + invoiceId + '/detail');
    const invoiceLineId = (await detail.json() as { lines: { id: string }[] }).lines[0]?.id;
    const claim = await request('claims', {
      invoiceId, customerId, invoiceLineId, qty: 1, claimDate: today, reason: 'Faulty display',
      resolution: 'invoice_credit', surplusMode: 'unit_customer_credit',
    });
    const { claimId } = await claim.json() as { claimId: string };

    expect(claim.status).toBe(201);
    const settle = { claimId, supplierId, settledDate: today, outcome };
    const key = crypto.randomUUID();

    expect((await request('claims/settle-rma', settle, key)).status).toBe(200);
    expect(await (await request('claims/settle-rma', settle, key)).json()).toMatchObject({ replayed: true });
    expect((await request('claims/settle-rma', settle)).status).toBe(409);
    const [stored] = await withTenantTx(db, orgId, tx => tx.select().from(claims).where(eq(claims.id, claimId)));

    expect(stored).toMatchObject({ resolution: 'invoice_credit', supplierRmaOutcome: outcome, claimStatus: 'settled' });

    const credits = await withTenantTx(db, orgId, tx => tx.select().from(supplierBills).where(eq(supplierBills.docType, 'VC')));

    expect(credits).toHaveLength(outcome === 'supplier_credit' ? 1 : 0);

    if (outcome === 'supplier_credit') {
      expect(credits[0]).toMatchObject({ supplierId, balanceDueMinor: 20000n, reference: stored?.claimNumber });
    }

    await assertTenantInvariants(db, orgId, outcome);
  });

  it('serializes competing defaults and allows clearing the final one', async () => {
    const { request, orgId } = await shop();
    const path = 'inventory/price-lists';
    const defaults = () => withTenantTx(db, orgId, tx =>
      tx.select().from(priceLists).where(and(eq(priceLists.isDefault, true), eq(priceLists.status, 'active'))));
    const results = await Promise.all(['A', 'B', 'C', 'D'].map(name => request(path, { name: 'Tier ' + name, isDefault: true })));

    expect(results.map(res => res.status)).toEqual([201, 201, 201, 201]);
    expect(await defaults()).toHaveLength(1);

    const lists = await withTenantTx(db, orgId, tx => tx.select().from(priceLists));
    const changes = await Promise.all(lists.map(l => request(path + '/' + l.id, { isDefault: true }, undefined, 'PATCH')));

    expect(changes.every(r => r.ok)).toBe(true);

    const after = await defaults();

    expect(after).toHaveLength(1);
    expect((await request(path + '/' + after[0]?.id, { isDefault: false }, undefined, 'PATCH')).ok).toBe(true);
    expect(await defaults()).toHaveLength(0);
  });

  it('uses real progress, replays dispatch once and disallows another after invoicing', async () => {
    const { request, orgId, customerId, line } = await shop();
    const res = await request('sales/orders', { customerId, docDate: today, lines: [{ ...line, qty: 2 }] });
    const { order } = await res.json() as { order: { id: string } };
    const path = 'sales/orders/' + order.id;
    const body = { docDate: today };
    const key = crypto.randomUUID();

    expect((await request(path + '/fulfill', {})).status).toBe(409);
    await expect(withTenantTx(db, orgId, tx =>
      tx.update(salesOrders).set({ status: 'fulfilled' }).where(eq(salesOrders.id, order.id))
    )).rejects.toThrow();

    const [a, b] = await Promise.all([request(path + '/dispatch', body, key), request(path + '/dispatch', body, key)]);

    expect([a.status, b.status]).toEqual([201, 201]);
    expect(await a.json()).toEqual(await b.json());
    expect((await request(path + '/dispatch', body)).status).toBe(409);
    expect((await request(path + '/fulfill', {})).status).toBe(409);
    const replaceDispatch = (linesJson: unknown[]) => withTenantTx(db, orgId, tx => tx.update(fulfillmentNotes)
      .set({ linesJson }).where(eq(fulfillmentNotes.sourceOrderId, order.id)));
    const [gdn] = await withTenantTx(db, orgId, tx => tx.select().from(fulfillmentNotes).where(eq(fulfillmentNotes.sourceOrderId, order.id)));

    await assertTenantInvariants(db, orgId, 'dispatched goods waiting for invoice');
    await replaceDispatch([]);
    expect((await request(path + '/invoice', { invoiceDate: today })).status).toBe(409);
    await replaceDispatch(gdn?.linesJson as unknown[]);
    expect((await request(path + '/invoice', { invoiceDate: today })).status).toBe(201);
    expect((await request(path + '/dispatch', body)).status).toBe(409);
    expect((await request(path + '/invoice', { invoiceDate: today })).status).toBe(409);
    await assertTenantInvariants(db, orgId, 'invoiced once');
  });

  it('posts split receipts atomically with exact amounts, ordered notes and duplicate protection', async () => {
    const { request, customerId, line, orgId } = await shop();
    const path = 'sales/invoices';
    const base = { invoiceDate: today, customerId, lines: [line], notes: 'Invoice note' };
    const cash = { amountMajor: '300.25', paymentMode: 'cash', notes: 'First payment' };
    const bank = { amountMajor: '699.75', paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK, notes: 'Final payment' };
    const invoices = () => withTenantTx(db, orgId, tx => tx.select().from(salesInvoices));
    const receipts = () => withTenantTx(db, orgId, tx => tx.select().from(salesReceipts));

    expect((await request(path, { ...base, inlineReceipts: [cash, { ...bank, bankAccountCode: 'missing' }] })).status).toBe(400);
    expect((await request(path, { ...base, inlineReceipts: [cash, { ...bank, bankAccountCode: undefined }] })).ok).toBe(false);
    expect((await request(path, { ...base, inlineReceipts: [cash, { ...bank, amountMajor: '699.76' }] })).status).toBe(400);
    expect((await request(path, { ...base, inlineReceipts: [cash, bank], inlineReceipt: cash })).ok).toBe(false);
    expect(await invoices()).toHaveLength(0);
    expect(await receipts()).toHaveLength(0);

    const payload = { ...base, inlineReceipts: [cash, bank] };
    const key = crypto.randomUUID();

    expect((await request(path, payload, key)).status).toBe(201);
    expect(await (await request(path, payload, key)).json()).toMatchObject({ replayed: true });
    expect((await request(path, { ...payload, inlineReceipts: [bank, cash] }, key)).status).toBe(409);
    expect((await invoices())[0]).toMatchObject({ status: 'paid', balanceDueMinor: 0n, paidMinor: 100000n });
    expect((await receipts()).map(r => r.notes).sort()).toEqual(['Final payment', 'First payment']);
    await assertTenantInvariants(db, orgId, 'multi-row inline receipts');
  });
});
