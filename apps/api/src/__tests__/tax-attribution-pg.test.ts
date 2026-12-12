import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, journalEntries, journalLines, withTenantTx } from '@tezaccount/db';
import { NOMINAL_CODES as codes } from '../modules/ledger/nominal-codes.js';
import { executeReportEngine } from '../modules/reports/report-runner.service.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { reportShop } from './report-cutoff.fixture.js';
import { db, today } from './workflow-shop.fixture.js';

const tax = 'tax_compliance';
const wht = 'wht_compliance';
const payment = { amountMajor: '90', whtMajor: '10', paymentMode: 'bank_transfer', bankAccountCode: codes.CURRENT_BANK };

async function linkedRateFixture(organizationId: string, valid: string, wrongType: string, foreign: string) {
  await withTenantTx(db, organizationId, async tx => {
    const names = await tx.select().from(accounts).where(eq(accounts.organizationId, organizationId));
    const control = names.find(a => a.code === codes.ADT_CONTROL);
    const cash = names.find(a => a.code === codes.CASH_ON_HAND);
    const [entry] = await tx.insert(journalEntries).values({
      organizationId, voucherType: 'JN', voucherNo: 'RATE-LINKS', entryDate: today, status: 'draft',
    }).returning();

    if (!control || !cash || !entry) {
      throw new Error('Missing tax control fixture');
    }

    const key = { organizationId, journalEntryId: entry.id };

    await tx.insert(journalLines).values([
      { ...key, lineNo: 1, accountId: cash.id, debitTxnMinor: 303n, debitBaseMinor: 303n },
      ...[valid, wrongType, foreign].map((taxRateId, index) => ({
        ...key, lineNo: index + 2, accountId: control.id, taxRateId, creditTxnMinor: 101n, creditBaseMinor: 101n,
      })),
    ]);
    await tx.update(journalEntries).set({ status: 'posted', postedAt: new Date() }).where(eq(journalEntries.id, entry.id));
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Recorded tax links and unassigned movements', () => {
  it('retains unlinked ADT and FED postings with separate reversal dates despite configured rates and GST', async () => {
    const { read, report, customerId, line, past, orgId, request } = await reportShop();

    for (const taxType of ['ADT', 'FED']) {
      await read('tax/rates', { taxType, code: 'STD', name: 'Standard', ratePct: 10, regionCode: 'PK' });
    }

    await read('sales/invoices', { customerId, invoiceDate: past, lines: [{ ...line, taxRatePct: 10 }] });

    const { journal } = await read<{ journal: { id: string } }>('accounting/journals', {
      entryDate: past, memo: 'Controls',
      lines: [
        { accountCode: codes.CASH_ON_HAND, debitMajor: '30.03' },
        { accountCode: codes.ADT_CONTROL, creditMajor: '10.01' },
        { accountCode: codes.FED_CONTROL, creditMajor: '20.02' },
      ],
    });

    await read('accounting/journals/' + journal.id + '/reverse', { reversalDate: today, reason: 'Correction' });

    for (const [type, amount] of [['adt', 10.01], ['fed', 20.02]] as const) {
      const detail = { engineId: tax, presetName: type + '_control_detail' };
      const original = await report({ ...detail, toDate: past });

      expect(original).toMatchObject([{ date: past, reversalOf: null, credit: amount, netMovement: amount, rateCode: null }]);
      expect(await report({ ...detail, fromDate: today })).toMatchObject([
        { date: today, reversalOf: original[0]?.voucher, debit: amount, netMovement: -amount, rateCode: null },
      ]);
      expect(await report({ ...detail, branchId: crypto.randomUUID() })).toEqual([]);
      expect((await request('reports/run', { ...detail, regionCode: 'PK' })).status).toBe(400);

      const summary = await read<{ report: ReportExecutionResult }>('reports/run', { engineId: tax, presetName: type + '_control_rate' });

      expect(summary.report.rows).toEqual([{ rateCode: null, lines: 2, missingRateLinks: 2, debit: amount, credit: amount, netMovement: 0 }]);
      expect(summary.report.totals).toMatchObject({ lines: 2, missingRateLinks: 2 });
      await expect(executeReportEngine(db, {
        ...detail, organizationId: orgId, basis: 'accrual', dataset: 'sales', hideCostAndMargin: true,
      })).rejects.toThrow(/Cost and margin/);
    }
  });

  it('requires the explicit rate ID, Organization and matching tax control even for equal amounts', async () => {
    const local = await reportShop();
    const other = await reportShop();
    const rate = async (fixture: typeof local, taxType: string, code: string) => (await fixture.read<{ rate: { id: string } }>(
      'tax/rates', { taxType, code, name: 'Control Link', ratePct: 10 }
    )).rate.id;
    const valid = await rate(local, 'ADT', 'ACTUAL');
    const wrongType = await rate(local, 'FED', 'FED');
    const foreign = await rate(other, 'ADT', 'FOREIGN');
    const summary = { engineId: tax, presetName: 'adt_control_rate' };

    await linkedRateFixture(local.orgId, valid, wrongType, foreign);
    expect(await local.report(summary)).toMatchObject([
      { rateCode: 'ACTUAL', lines: 1, missingRateLinks: 0, netMovement: 1.01 },
      { rateCode: null, lines: 2, missingRateLinks: 2, netMovement: 2.02 },
    ]);
    expect(await other.report(summary)).toEqual([]);
  });

  it('shows Customer WHT and later voids without borrowing a rate from a Supplier or the rate list', async () => {
    const { read, report, request, customerId, past } = await reportShop();
    const input = { engineId: wht, presetName: 'wht_advance_unrated' };
    const { receiptId } = await read<{ receiptId: string }>('sales/tranches', {
      customerId, paymentDate: past, holdAsAdvance: true, ...payment,
    });

    await read('tax/rates', { taxType: 'WHT', code: 'TEN', name: 'Ten Percent', ratePct: 10 });
    await read('sales/receipts/' + receiptId + '/void', { voidDate: today, reason: 'Correction' });
    expect(await report({ ...input, customerIds: [customerId] })).toMatchObject([
      { date: past, account: 'CUS1', wht: 10 }, { date: today, account: 'CUS1', wht: -10 },
    ]);
    expect(await report({ ...input, customerIds: [crypto.randomUUID()] })).toEqual([]);
    expect((await request('reports/run', { ...input, rateCode: 'TEN' })).status).toBe(400);
  });

  it('keeps matching FBR payments and reversals unassigned, including when only one Supplier exists', async () => {
    const { read, report, supplierId, billId, past } = await reportShop();
    const input = { engineId: wht, presetName: 'wht_deductions_supplier_control' };
    const { payment: remit } = await read<{ payment: { id: string } }>('tax/wht-payments', {
      paymentDate: past, bankAccountCode: codes.CURRENT_BANK, taxPeriod: past.slice(0, 7), amountMajor: '10', cprNumber: 'CPR-10',
    });

    await read('purchases/payments', { supplierId, billId, paymentDate: past, ...payment });
    await read('accounting/journals/' + remit.id + '/reverse', { reversalDate: today, reason: 'Correction' });

    const { report: all } = await read<{ report: ReportExecutionResult }>('reports/run', input);

    expect(all.rows).toHaveLength(3);
    expect(all.rows.filter(row => row.party === null)).toMatchObject([
      { cpr: 'CPR-10', date: past, remitted: 10, wht: null }, { cpr: 'CPR-10', date: today, remitted: -10, wht: null },
    ]);
    expect(all.totals).toEqual({ count: 3, wht: 10, remitted: 0 });
    expect(await report({ ...input, supplierIds: [supplierId] })).toMatchObject([{ account: 'SUP1', wht: 10 }]);
    expect(await report({ ...input, branchId: crypto.randomUUID() })).toEqual([]);
    expect(await report({ ...input, partyId: crypto.randomUUID() })).toEqual([]);
  });
});
