import { eq } from 'drizzle-orm';
import { accounts, withTenantTx } from '@tezaccount/db';
import { toMinor } from '@tezaccount/shared';
import { describe, expect, it } from 'vitest';
import { NOMINAL_CODES as codes } from '../modules/ledger/nominal-codes.js';
import { executeReportEngine } from '../modules/reports/report-runner.service.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { db, shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Cash basis ledger activity', () => {
  it('keeps the Nominal directory separate from financial statement and Journal Day Book access', async () => {
    const { orgId } = await shop();
    const base = {
      organizationId: orgId, actorRole: 'manager' as const, basis: 'accrual' as const, dataset: 'sales' as const,
      actorPermissions: { coa_nominals: ['view'], cost_visibility: ['view'], analytical_reports: ['view'] },
    };
    const run = (engineId: string, presetName: string) => executeReportEngine(db, { ...base, engineId, presetName });

    expect((await run('financial_statements', 'nominal_directory')).rows.length).toBeGreaterThan(0);
    await expect(run('financial_statements', 'trial_balance')).rejects.toThrow(/Financial statements/);
    await expect(run('ledger_activity', 'journal_day_book')).rejects.toThrow(/Ledger activity/);
    await expect(run('analytical_crosstab', 'profit_pivot')).rejects.toThrow(/Nominal analysis/);
  });

  it('uses exactly the settled portion in the Receipt period and keeps the original voucher date', async () => {
    const { request, orgId, customerId, line, past } = await shop();
    const sale = await request('sales/invoices', {
      customerId, invoiceDate: past, lines: [line, { ...line, unitPriceMajor: '120.21' }],
    });

    expect(sale.status).toBe(201);

    const { invoiceId } = await sale.json() as { invoiceId: string };
    const run = async (engineId: string, presetName: string, dates: object) => {
      const res = await request('reports/run', { engineId, presetName, basis: 'cash', ...dates });

      expect(res.status, await res.clone().text()).toBe(200);

      return (await res.json() as { report: ReportExecutionResult }).report;
    };

    for (const amountMajor of ['110.01', '10.02']) {
      const receipt = await request('sales/tranches', {
        customerId, invoiceId, paymentDate: today, amountMajor, paymentMode: 'bank_transfer', bankAccountCode: codes.CURRENT_BANK,
      });

      expect(receipt.status).toBe(201);
    }

    const range = { fromDate: today, toDate: today };
    const activity = await run('ledger_activity', 'nominal_activities', range);
    const income = activity.rows.filter(r => r.code === codes.SALES_INCOME);
    const trial = await run('financial_statements', 'trial_balance', { toDate: today });
    const opened = await run('ledger_activity', 'nominal_activities', { toDate: past });

    expect(opened.rows.some(r => r.code === codes.SALES_INCOME)).toBe(false);
    expect(trial.rows.find(r => r.code === codes.SALES_INCOME)).toMatchObject({ credit: 120.03 });
    expect(income.length).toBeGreaterThan(0);
    expect(income.every(r => r.date === past)).toBe(true);
    expect(income.reduce((sum, r) => sum + toMinor(String(r.credit)), 0n)).toBe(12003n);

    const [sales] = await withTenantTx(db, orgId, tx => tx.select().from(accounts).where(eq(accounts.code, codes.SALES_INCOME)));

    if (!sales) {
      throw new Error('Missing income Nominal');
    }

    const filter = { ...range, nominalIds: [sales.id], sectionIds: [sales.sectionId] };
    const selected = await run('ledger_activity', 'nominal_activities', filter);

    expect(selected.rows.map(r => r.credit)).toEqual(income.map(r => r.credit));
    expect(selected.rows.every(r => r.code === codes.SALES_INCOME)).toBe(true);
    expect((await run('ledger_activity', 'nominal_activities', { ...filter, sectionIds: [crypto.randomUUID()] })).rows).toEqual([]);
    const book = await run('ledger_activity', 'journal_day_book', range);

    expect(book.rows.some(r => r.type === 'SI')).toBe(true);
    expect(book.rows.every(r => r.totalDebit === r.totalCredit)).toBe(true);
    const final = await request('sales/tranches', {
      customerId, invoiceId, paymentDate: today, amountMajor: '1000.18', paymentMode: 'bank_transfer', bankAccountCode: codes.CURRENT_BANK,
    });

    expect(final.status).toBe(201);
    const before = await run('financial_statements', 'trial_balance', { toDate: past });
    const after = await run('financial_statements', 'trial_balance', range);

    expect(before.rows.some(r => r.code === codes.SALES_INCOME)).toBe(false);
    expect(after.rows.find(r => r.code === codes.SALES_INCOME)).toMatchObject({ credit: 1120.21, opening: 0, movement: -1120.21 });
    expect((await run('ledger_activity', 'nominal_activities', { toDate: past })).rows.some(r => r.code === codes.SALES_INCOME)).toBe(false);
    await expect(executeReportEngine(db, {
      organizationId: orgId, actorRole: 'manager', actorPermissions: { analytical_reports: ['view'], cost_visibility: ['view'] },
      engineId: 'analytical_crosstab', presetName: 'bank_pivot', basis: 'accrual', dataset: 'sales',
    })).rejects.toThrow(/bank/i);
  });
});
