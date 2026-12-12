import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  accounts, businessUnits, interUnitClearingEntries, journalLines,
  salesInvoiceLines, stockLots, withTenantTx,
} from '@tezaccount/db';
import { NOMINAL_CODES as codes } from '../modules/ledger/nominal-codes.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

async function splitReturn(extraLot: boolean) {
  const { request, orgId, customerId, supplierId, line } = await shop();
  const { productId } = line;
  const [unitA] = await withTenantTx(db, orgId, tx => tx.select().from(businessUnits).where(eq(businessUnits.code, 'GEN')));
  const added = await request('masters/business-units', { code: 'B', name: 'Unit B', priorityRank: 2 });
  const { businessUnit: unitB } = await added.json() as { businessUnit: { id: string } };

  if (extraLot) {
    const purchase = await request('purchases/bills', {
      supplierId, billDate: today, lines: [{ productId, qty: 2, unitCostMajor: '100' }],
    });

    expect(purchase.status).toBe(201);
  }

  const invoice = await request('sales/invoices', {
    customerId, invoiceDate: today, lines: [
      { ...line, qty: extraLot ? 13 : 1, businessUnitId: unitA?.id },
      { ...line, businessUnitId: unitB.id },
    ],
  });

  expect(invoice.status).toBe(201);
  const { invoiceId } = await invoice.json() as { invoiceId: string };
  const sold = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoiceLines)
    .where(eq(salesInvoiceLines.invoiceId, invoiceId)).orderBy(salesInvoiceLines.lineNo));
  const note = await request('sales/credits', {
    invoiceId, creditDate: today, restockType: 'quarantine_claim',
    lines: sold.map(item => ({ invoiceLineId: item.id, productId, qty: Number(item.qtyBase) })),
  });

  expect(note.status, await note.clone().text()).toBe(201);
  const lots = await withTenantTx(db, orgId, tx => tx.select().from(stockLots)
    .where(eq(stockLots.sourceDocType, 'SC')).orderBy(stockLots.lotCode));
  const settle = (lotId?: string, businessUnitId?: string) => request('claims/settle-quarantine-lot', {
    lotId, businessUnitId, settledDate: today, outcome: 'written_off',
  });

  return { orgId, request, settle, lots, unitA, unitB };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Business Unit attribution for returns', () => {
  it('rejects writing both units’ Stock Lots off against B', async () => {
    const { orgId, settle, lots, unitA, unitB } = await splitReturn(false);
    const [a, b] = lots;
    const wrong = await settle(a?.id, unitB.id);
    const correct = await settle(b?.id, unitB.id);

    expect([wrong.status, correct.status]).toEqual([400, 200]);
    expect(await wrong.json()).toMatchObject({ code: 'QUARANTINE_UNIT_MISMATCH' });
    expect((await settle(a?.id, unitA?.id)).status).toBe(200);
    await assertTenantInvariants(db, orgId);
  });

  it('keeps the exact Business Unit for every split across Stock Lots and lot code changes', async () => {
    const { orgId, request, settle, lots, unitB } = await splitReturn(true);

    expect(lots.map(lot => lot.qtyReceivedBase)).toEqual(['12.0000', '1.0000', '1.0000']);
    await withTenantTx(db, orgId, tx => tx.update(stockLots).set({ lotCode: 'Re-labelled' }).where(eq(stockLots.id, lots[0]?.id ?? '')));
    const response = await request('inventory/shelf-warranty');
    const board = await response.json() as { lots: { id: string; businessUnitName: string }[] };

    expect(lots.map(lot => board.lots.find(row => row.id === lot.id)?.businessUnitName)).toEqual(['General', 'General', 'Unit B']);

    for (const lot of lots) {
      expect((await settle(lot.id)).status).toBe(200);
    }

    const entries = await withTenantTx(db, orgId, tx => tx.select({
      unit: journalLines.businessUnitId, debit: journalLines.debitBaseMinor, credit: journalLines.creditBaseMinor,
    }).from(journalLines).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
      .where(eq(accounts.code, codes.QUARANTINE_STOCK)));

    expect(entries.filter(row => row.unit === unitB.id && row.credit > 0n)).toMatchObject([{ credit: 10000n }]);

    for (const unit of new Set(entries.map(row => row.unit))) {
      expect(entries.filter(row => row.unit === unit).reduce((sum, row) => sum + row.debit - row.credit, 0n)).toBe(0n);
    }

    await assertTenantInvariants(db, orgId);
  });

  it.each([false, true])('mirrors a cash refund in clearing only through the shared till, dedicated=%s', async dedicated => {
    const { request, orgId, line, customerId } = await shop();
    const [cash] = await withTenantTx(db, orgId, tx => tx.select().from(accounts).where(eq(accounts.code, codes.CASH_ON_HAND)));
    const created = await request('masters/business-units', {
      code: 'B', name: 'Unit B', priorityRank: 2, defaultCashAccountId: dedicated ? cash?.id : undefined,
    });
    const { businessUnit } = await created.json() as { businessUnit: { id: string } };
    const invoice = await request('sales/invoices', {
      customerId, invoiceDate: today, lines: [{ ...line, unitPriceMajor: '100', businessUnitId: businessUnit.id }],
      inlineReceipt: { amountMajor: '100', paymentMode: 'cash', bankAccountCode: codes.CASH_ON_HAND },
    });

    expect(invoice.status, await invoice.clone().text()).toBe(201);
    const { invoiceId } = await invoice.json() as { invoiceId: string };
    const [sold] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.invoiceId, invoiceId)));
    const key = crypto.randomUUID();
    const refund = () => request('claims', {
      customerId, invoiceId, invoiceLineId: sold?.id, claimDate: today, qty: 1, resolution: 'partial_allowance',
      reason: 'Faulty unit', approvedAmountMajor: '50', surplusMode: 'cash_refund',
    }, key);
    const posted = await refund();

    expect(posted.status, await posted.clone().text()).toBe(201);
    const { claimId } = await posted.json() as { claimId: string };

    expect(await (await refund()).json()).toMatchObject({ claimId, replayed: true });
    const rows = await withTenantTx(db, orgId, tx => tx.select().from(interUnitClearingEntries)
      .where(eq(interUnitClearingEntries.sourceEntityId, claimId)));
    const summary = await request('reports/run', { engineId: 'business_unit_settlement', basis: 'accrual' });
    const { report } = await summary.json() as { report: { rows: { code: string; clearingDue: number }[] } };
    const balances = await withTenantTx(db, orgId, tx => tx.select({
      debit: journalLines.debitBaseMinor, credit: journalLines.creditBaseMinor,
    }).from(journalLines).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
      .where(and(eq(accounts.code, codes.INTER_UNIT_CLEARING), eq(journalLines.businessUnitId, businessUnit.id))));
    const net = balances.reduce((sum, row) => sum + row.debit - row.credit, 0n);

    expect(net).toBe(dedicated ? 0n : 5000n);
    expect(report.rows.find(row => row.code === 'B')?.clearingDue).toBe(dedicated ? 0 : 50);
    expect(rows).toMatchObject(dedicated ? [] : [{
      sourceEntityType: 'claim', fromUnitId: businessUnit.id, toUnitId: null, amountMinor: 5000n,
      journalEntryId: expect.any(String), reason: 'claim_refund_clearing',
    }]);
    await assertTenantInvariants(db, orgId);
  });
});
