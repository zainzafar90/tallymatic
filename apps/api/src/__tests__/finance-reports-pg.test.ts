import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, organizations, withTenantTx } from '@tezaccount/db';
import { hasReportCatalogKey, slugifyColumnLabel } from '@tezaccount/shared';
import { NOMINAL_CODES as codes } from '../modules/ledger/nominal-codes.js';
import { executeReportEngine } from '../modules/reports/report-runner.service.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { goodsReceiptFixture } from './goods-receipt.fixture.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const engineId = 'financial_statements';

describe.skipIf(!process.env.RUN_PG_TESTS)('Management statements', () => {
  it('ties opening balances, both movement sides, closing balances and statement periods to posted Nominals', async () => {
    const { request, past, orgId } = await shop();
    const journal = async (entryDate: string, debit: string, credit: string, amount: string) => {
      const response = await request('accounting/journals', {
        entryDate, reference: 'Statement', memo: 'Statement test', lines: [
          { accountCode: debit, debitMajor: amount, creditMajor: '0' },
          { accountCode: credit, creditMajor: amount, debitMajor: '0' },
        ],
      });

      expect(response.status, await response.clone().text()).toBe(201);
    };
    const run = async (variant: string, filters: object = {}) => {
      const response = await request('reports/run', {
        engineId, presetName: variant, ...(variant === 'nominal_directory' ? {} : { fromDate: today, toDate: today }), ...filters,
      });

      expect(response.status, await response.clone().text()).toBe(200);

      const { report } = await response.json() as { report: ReportExecutionResult };

      for (const key of ['titles.' + variant, 'presets.' + variant, ...report.columns.map(c => 'columns.' + slugifyColumnLabel(c.label)),
        ...Object.keys(report.totals).map(k => 'totals.' + k)]) {
        expect(hasReportCatalogKey(key), key).toBe(true);
      }

      return report;
    };

    await journal(past, codes.CURRENT_BANK, codes.OWNER_CAPITAL, '100.01');
    await journal(past, codes.CURRENT_BANK, codes.SALES_INCOME, '23.40');
    await journal(today, codes.OPERATING_EXPENSE, codes.CURRENT_BANK, '180.01');
    await journal(today, codes.CURRENT_BANK, codes.SALES_INCOME, '50');
    await journal(today, codes.COGS, codes.OPERATING_EXPENSE, '5.28');

    const trial = await run('trial_balance');
    const six = await run('trial_balance_six_columns');

    expect(trial.rows.find(r => r.code === codes.OWNER_CAPITAL)).toMatchObject({ credit: 100.01 });
    expect(trial.rows.find(r => r.code === codes.CURRENT_BANK)).toMatchObject({ credit: 6.6 });

    for (const basis of ['accrual', 'cash']) {
      const dated = await run('balance_sheet', { basis });
      const standard = await run('balance_sheet', { basis, fromDate: undefined });

      expect(dated.totals).toEqual(standard.totals);
      expect(dated.rows.map(r => r.balance)).toEqual(standard.rows.map(r => r.balance));
    }

    expect(trial.rows.find(r => r.code === codes.CURRENT_BANK)).toMatchObject({ opening: 123.41, movement: -130.01 });
    expect(six.columns).toHaveLength(8);
    expect(six.rows.find(r => r.code === codes.CURRENT_BANK)).toMatchObject({
      openingDebit: 123.41, openingCredit: 0, debit: 50, credit: 180.01, closingDebit: 0, closingCredit: 6.6,
    });
    expect(six.rows.find(r => r.code === codes.OWNER_CAPITAL)).toMatchObject({ openingCredit: 100.01, closingCredit: 100.01, debit: 0, credit: 0 });
    expect(six.totals).toMatchObject({ debit: 235.29, credit: 235.29, balanced: 'Balanced' });
    expect(six.totals.openingDebit).toEqual(six.totals.openingCredit);
    expect(six.totals.closingDebit).toEqual(six.totals.closingCredit);

    const periodic = await run('periodic_trial_balance');

    expect(periodic.rows.find(r => r.code === codes.CURRENT_BANK)).toMatchObject({ debit: 50, credit: 180.01, netCredit: 130.01 });
    expect(periodic.rows.some(r => r.code === codes.OWNER_CAPITAL)).toBe(false);

    const sheet = await run('periodic_balance_sheet');

    expect(sheet.rows.find(r => r.code === codes.CURRENT_BANK)).toMatchObject({ opening: 123.41, movement: -130.01, closing: -6.6 });
    expect(sheet.rows.find(r => r.code === 'CY-PNL')).toMatchObject({ opening: 23.4, movement: -130.01, closing: -106.61 });
    expect(sheet.totals.balanced).toBe('Yes');

    const summary = await run('profit_and_loss_summary');
    const detail = await run('profit_and_loss_detailed');
    const income = await run('income_statement');
    const expenses = await run('expense_nominal_summary');

    expect(summary.rows.every(r => !r.code)).toBe(true);
    expect(detail.rows.find(r => r.code === codes.OPERATING_EXPENSE)).toMatchObject({ debit: 180.01, credit: 5.28, amount: 174.73 });
    expect(expenses.rows.map(r => r.code)).toEqual([codes.COGS, codes.OPERATING_EXPENSE]);
    expect(expenses.totals.expenses).toBe(180.01);
    expect(income.rows[0]).toMatchObject({ revenue: 50, costOfSales: 5.28, grossProfit: 44.72, operatingExpenses: 174.73, netProfit: -130.01 });

    for (const result of [summary, detail, income]) {
      expect(result.totals.netProfit).toBe(-130.01);
    }

    const compare = await run('profit_and_loss_comparative', { compareFromDate: past, compareToDate: past });

    expect(compare.rows.find(r => r.code === codes.SALES_INCOME)).toMatchObject({ current: 50, comparison: 23.4, change: 26.6 });
    expect(compare.totals).toMatchObject({ netProfit: -130.01, comparisonProfit: 23.4, profitChange: -153.41 });

    const comparative = { engineId, presetName: 'profit_and_loss_comparative', fromDate: today, toDate: today };
    const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);

    expect((await run(comparative.presetName)).totals).toMatchObject({ compareFromDate: yesterday, compareToDate: yesterday });
    expect((await request('reports/run', { ...comparative, compareFromDate: past })).status).toBe(400);
    expect((await request('reports/run', { ...comparative, compareFromDate: today, compareToDate: past })).status).toBe(400);
    expect((await request('reports/run', { ...comparative, presetName: 'periodic_balance_sheet', branchId: crypto.randomUUID() })).status).toBe(400);

    for (const report of [six, periodic, sheet, summary, detail, income, expenses, compare]) {
      const csv = await request('reports/export', { ...comparative, presetName: report.presetName, format: 'csv' });

      expect(csv.status).toBe(200);
      expect((await csv.text()).split('\r\n')[0]).toBe(report.columns.map(c => c.label).join(','));
    }

    const [bank] = await withTenantTx(db, orgId, tx => tx.select().from(accounts)
      .where(and(eq(accounts.organizationId, orgId), eq(accounts.code, codes.CURRENT_BANK))));
    if (!bank) {
      throw new Error('Bank fixture missing');
    }

    const directory = await run('nominal_directory', { sectionId: bank.sectionId, nominalId: bank.id });
    const selected = { sectionIds: [bank.sectionId, crypto.randomUUID()], nominalIds: [bank.id, crypto.randomUUID()] };

    expect((await run('nominal_directory', selected)).rows).toEqual(directory.rows);
    expect((await request('reports/run', { engineId, presetName: 'trial_balance', basis: 'cash', ...selected })).status).toBe(400);
    expect((await run('nominal_directory', { ...selected, sectionIds: [crypto.randomUUID()] })).rows).toEqual([]);

    const activity = { engineId: 'ledger_activity', ...selected };
    const ledger = await run('nominal_activities', activity);

    expect(ledger.rows).toMatchObject([
      { code: codes.CURRENT_BANK, debit: 0, credit: 180.01 },
      { code: codes.CURRENT_BANK, debit: 50, credit: 0 },
    ]);
    expect((await run('nominal_activities', { ...activity, basis: 'cash' })).rows).toEqual([]);
    expect((await run('nominal_activities', { ...activity, sectionIds: [crypto.randomUUID()] })).rows).toEqual([]);
    const hiddenBank = await executeReportEngine(db, {
      ...activity, organizationId: orgId, presetName: 'nominal_activities', actorRole: 'manager', dataset: 'sales', basis: 'accrual',
      actorPermissions: { gl_daybook: ['view'], cost_visibility: ['view'] },
    });

    expect(hiddenBank.rows).toEqual([]);
    const journalSummary = await run('journal_day_book', { engineId: 'ledger_activity' });

    expect(journalSummary.rows).toHaveLength(3);
    expect(journalSummary.rows[0]).toMatchObject({ currency: 'PKR', reversal: 'No', rate: '1.00000000' });
    expect(journalSummary.rows.every(row => row.totalCredit === row.totalDebit)).toBe(true);
    expect(directory.rows).toEqual([expect.objectContaining({ code: codes.CURRENT_BANK, currency: 'PKR', status: 'active' })]);

    for (const presetName of ['nominal_directory', 'trial_balance_six_columns', 'periodic_balance_sheet']) {
      const restricted = await executeReportEngine(db, {
        engineId, organizationId: orgId, basis: 'accrual', dataset: 'sales', actorRole: 'manager', fromDate: today, toDate: today,
        actorPermissions: { trial_balance: ['view'], cost_visibility: ['view'] }, presetName,
      });

      expect(restricted.rows.some(r => r.code === codes.CURRENT_BANK)).toBe(false);
    }
  });

  it('recognizes cash profit in the receipt period and includes comparison-only postings', async () => {
    const { request, line, customerId, past } = await shop();
    const invoice = await request('sales/invoices', { customerId, invoiceDate: past, lines: [line] });

    expect(invoice.status).toBe(201);

    const { invoiceId } = await invoice.json() as { invoiceId: string };
    const receipt = await request('sales/tranches', {
      customerId, paymentDate: today, amountMajor: '500', paymentMode: 'cash', bankAccountCode: codes.CASH_ON_HAND,
      allocationMode: 'pro_rata', invoiceAllocations: [{ invoiceId, amountMajor: '500' }],
    });

    expect(receipt.status, await receipt.clone().text()).toBe(201);

    const compare = async (basis: string) => {
      const response = await request('reports/run', {
        engineId, presetName: 'profit_and_loss_comparative', basis,
        fromDate: today, toDate: today, compareFromDate: past, compareToDate: past,
      });

      expect(response.status).toBe(200);

      return (await response.json() as { report: ReportExecutionResult }).report;
    };

    expect((await compare('cash')).totals).toMatchObject({ netProfit: 400, comparisonProfit: 0 });
    expect((await compare('accrual')).rows.find(r => r.code === codes.SALES_INCOME)).toMatchObject({ current: 0, comparison: 1000 });
  });

  it.each([['KWD', 1.235], ['JPY', 1235]] as const)('uses %s base digits for opening and movement', async (baseCurrency, value) => {
    const f = await goodsReceiptFixture();

    await withTenantTx(f.db, f.organizationId, async tx => {
      await tx.update(organizations).set({ baseCurrency }).where(eq(organizations.id, f.organizationId));
      await tx.update(accounts).set({ currencyCode: baseCurrency }).where(eq(accounts.organizationId, f.organizationId));
    });

    const purchase = await f.post('bills', {
      supplierId: f.supplierId, billDate: f.date, lines: [{ productId: f.productId, qty: 1, unitCostMinor: '1235' }],
    });

    expect(purchase.status, await purchase.clone().text()).toBe(201);

    const run = (fromDate: string) => executeReportEngine(f.db, {
      organizationId: f.organizationId, actorRole: 'owner', engineId, presetName: 'trial_balance_six_columns',
      basis: 'accrual', dataset: 'sales', fromDate,
    });
    const next = new Date(Date.parse(f.date) + 86400000).toISOString().slice(0, 10);

    expect((await run(f.date)).totals).toMatchObject({ debit: value, credit: value, openingDebit: 0, closingDebit: value });
    expect((await run(next)).totals).toMatchObject({ openingDebit: value, openingCredit: value, debit: 0, credit: 0 });
  });
});
