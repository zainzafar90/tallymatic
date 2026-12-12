import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, customers, salesInvoices, salesReceipts, withTenantTx } from '@tezaccount/db';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { db, shop } from './workflow-shop.fixture.js';

const engineId = 'receivables_aging';
const date = '2025-03-01';
const previous = '2025-02-28';
const range = { fromDate: date, toDate: date };
const compare = { compareFromDate: previous, compareToDate: previous };

async function setup() {
  const { orgId: organizationId, customerId, request } = await shop();
  const otherId = crypto.randomUUID();

  await withTenantTx(db, organizationId, async tx => {
    const [bank] = await tx.select().from(accounts).where(eq(accounts.isBankOrCash, true)).limit(1);

    if (!bank) {
      throw new Error('Missing bank account');
    }

    await tx.insert(customers).values({
      id: otherId, organizationId, accountNumber: 'CUS2', businessName: 'Customer One', customFields: ['East', '', '', ''],
    });

    const invoice = {
      organizationId, customerId, invoiceDate: date, dueDate: date, subtotalMinor: 1234n, totalMinor: 1234n, balanceDueMinor: 1234n,
    };

    await tx.insert(salesInvoices).values([
      { ...invoice, invoiceNumber: 'SI-01' },
      { ...invoice, invoiceNumber: 'SI-02', status: 'voided' },
      { ...invoice, invoiceNumber: 'SI-03', status: 'draft' },
      { ...invoice, invoiceNumber: 'SI-04', origin: 'opening_balance' },
      { ...invoice, invoiceNumber: 'SC-05', docType: 'SC', invoiceDate: previous, status: 'paid', balanceDueMinor: 0n },
    ]);

    const receipt = {
      organizationId, customerId, receiptDate: previous, bankAccountId: bank.id, cashAmountMinor: 1001n,
      totalSettledMinor: 1002n, whtAmountMinor: 1n, createdAt: new Date('2025-02-28T19:00:00.000Z'),
    };

    await tx.insert(salesReceipts).values([
      { ...receipt, voucherNo: 'SR-01' },
      { ...receipt, voucherNo: 'SR-02', status: 'voided' },
      { ...receipt, voucherNo: 'SR-03', customerId: otherId, createdAt: new Date('2025-02-28T18:59:59.999Z') },
      { ...receipt, voucherNo: 'SR-04', receiptDate: date, createdAt: new Date('2025-03-01T19:00:00.000Z') },
      { ...receipt, voucherNo: 'SR-05', receiptDate: date, createdAt: new Date('2025-03-01T18:59:59.999Z') },
    ]);
  });

  async function run(presetName: string, filters = {}) {
    const response = await request('reports/run', { engineId, presetName, ...range, ...filters });

    expect(response.status, await response.clone().text()).toBe(200);

    return (await response.json() as { report: ReportExecutionResult }).report;
  }

  return { run, request, customerId, otherId };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Sale Recovery', () => {
  it('filters and orders by creation in Pakistan while preserving the receipt date', async () => {
    const { run, customerId, otherId } = await setup();
    const preset = 'receipts_by_creation';
    const result = await run(preset, { customerIds: [customerId], groupBy: 'party' });

    expect(result.rows).toMatchObject([
      { number: 'SR-05', creationDate: date, date, groupTotal: 20.04 },
      { number: 'SR-01', creationDate: date, date: previous },
    ]);
    expect((await run(preset, { customerIds: [otherId] })).rows).toEqual([]);
    expect((await run('receipts_register')).rows).toMatchObject([{ number: 'SR-04' }, { number: 'SR-05' }]);
  });

  it('compares signed sales, posted receipts and WHT independently by Customer', async () => {
    const { run, request, customerId } = await setup();
    const presetName = 'recovery_comparative';
    const result = await run(presetName, compare);

    expect(result.rows).toMatchObject([
      { account: 'CUS1', netSales: 12.34, comparisonSales: -12.34, salesChange: 24.68,
        cash: 20.02, wht: 0.02, settled: 20.04, comparisonCash: 10.01, comparisonWht: 0.01, comparisonSettled: 10.02, settledChange: 10.02 },
      { account: 'CUS2', netSales: 0, settled: 0, comparisonSettled: 10.02, settledChange: -10.02 },
    ]);
    const exportFile = await request('reports/export', { engineId, presetName, ...range, ...compare, format: 'csv' });
    const csv = await exportFile.text();

    expect(csv).toContain(range.fromDate + ' – ' + range.toDate);
    expect(csv).toContain(compare.compareFromDate + ' – ' + compare.compareToDate);
    expect(result.totals).toMatchObject({ ...range, ...compare, netSales: 12.34, settledChange: 0 });
    expect((await run(presetName, { masterFields: [['East'], [], [], []] })).rows).toMatchObject([{ account: 'CUS2' }]);
    expect((await run(presetName, { customerIds: [customerId] })).rows).toMatchObject([{ account: 'CUS1' }]);
    expect((await run(presetName, { compareFromDate: date, compareToDate: date })).totals).toMatchObject({ salesChange: 0 });
    expect((await request('reports/run', { engineId, presetName, compareFromDate: date })).status).toBe(400);
    expect((await request('reports/run', { engineId, presetName: 'receipts_by_creation', ...compare })).status).toBe(400);
  });
});
