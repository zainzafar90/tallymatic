import { describe, expect, it } from 'vitest';
import { executeReportEngine } from '../modules/reports/report-runner.service.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { bankAccountCode, reason, settlementShop } from './settlement-history.fixture.js';
import { db, today } from './workflow-shop.fixture.js';

const recovery = { engineId: 'receivables_aging', presetName: 'receipts_invoice_recovery' };
const byInvoice = { ...recovery, presetName: 'receipts_invoice_recovery_by_invoice_date' };
const bySeller = { engineId: 'workforce_commissions', presetName: 'commission_seller_products' };
const commission = { ...bySeller, presetName: 'commission_products' };

async function setup() {
  const fixture = await settlementShop();
  const { post, customerId, line, past } = fixture;
  const sale = async (invoiceDate = past, salespersonId?: string, qty = 1) =>
    (await post<{ invoiceId: string }>('sales/invoices', {
      customerId, invoiceDate, salespersonId, lines: [{ ...line, qty }],
    })).invoiceId;
  const staff = async (code: string, commissionRatePct: number) =>
    (await post<{ employee: { id: string } }>('workforce/employees', {
      code, name: 'Seller ' + code, commissionEligible: true, commissionRatePct,
    })).employee.id;
  const run = async (input: typeof recovery, filters = {}) =>
    (await post<{ report: ReportExecutionResult }>('reports/run', { ...input, ...filters })).report;

  return { ...fixture, sale, staff, run };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Explicit Product attribution', () => {
  it('counts a Receipt once across Invoices and keeps the remaining advance separate from all Product amounts', async () => {
    const { post, request, run, customerId, sale, past, middle, snapshot } = await setup();
    const first = await sale();
    const second = await sale(middle);
    const { receiptId } = await post<{ receiptId: string }>('sales/tranches', {
      customerId, paymentDate: today, amountMajor: '1000.00', paymentMode: 'bank_transfer', bankAccountCode,
      invoiceAllocations: [{ invoiceId: first, amountMajor: '700.01' }, { invoiceId: second, amountMajor: '200.08' }],
    });
    const before = await snapshot();
    const byReceipt = await run(recovery, { fromDate: today, toDate: today, customerIds: [customerId] });

    expect(byReceipt.rows).toMatchObject([
      { date: today, invoiceDate: past, amount: 700.01, unallocated: 0, assignedToProducts: 0, unattributed: 700.01 },
      { date: today, invoiceDate: middle, amount: 200.08, unallocated: 0, assignedToProducts: 0, unattributed: 200.08 },
      { invoiceNo: null, invoiceDate: null, amount: 99.91, unallocated: 99.91, other: 0, unattributed: 99.91 },
    ]);
    expect(byReceipt.totals).toEqual({ count: 1, settled: 1000, assignedToProducts: 0, unattributed: 1000 });
    expect((await run(recovery, { toDate: middle })).rows).toEqual([]);
    expect((await run(byInvoice, { fromDate: middle, toDate: middle })).totals).toMatchObject({ count: 1, settled: 200.08 });
    expect((await run(byInvoice)).totals).toEqual({ count: 1, settled: 900.09, assignedToProducts: 0, unattributed: 900.09 });
    expect((await run(recovery, { masterFields: [[], [], [], ['Other']] })).rows).toEqual([]);
    expect((await run(recovery, { customerIds: [crypto.randomUUID()] })).rows).toEqual([]);

    const csv = await request('reports/export', { ...recovery, format: 'csv' });

    expect(csv.status).toBe(200);
    expect(await csv.text()).toContain('Assigned to Products,Unattributed Amount');
    expect(await snapshot()).toEqual(before);
    await post('sales/receipts/' + receiptId + '/allocate', {
      allocationDate: today, invoiceAllocations: [{ invoiceId: second, amountMajor: '99.91' }],
    });
    expect((await run(byInvoice)).rows).toMatchObject([{ amount: 700.01 }, { amount: 299.99 }]);
    await post('sales/receipts/' + receiptId + '/void', { voidDate: today, reason });
    expect((await run(recovery)).rows).toEqual([]);
    expect((await run(byInvoice)).rows).toEqual([]);
  });

  it('keeps gross settled WHT and refunded advances out of Product sales', async () => {
    const { post, run, customerId, sale, past, receipt } = await setup();
    const invoiceId = await sale();

    await post('sales/tranches', {
      customerId, invoiceId, paymentDate: past, amountMajor: '900', whtMajor: '100', paymentMode: 'bank_transfer', bankAccountCode,
    });

    const advance = await receipt(undefined, '30.50', today);

    await post('sales/receipts/' + advance + '/refund', { refundDate: today, amountMajor: '20', bankAccountCode, reason });
    expect((await run(recovery)).rows).toMatchObject([
      { invoiceNo: null, amount: 30.5, unallocated: 10.5, other: 20, unattributed: 30.5 },
      { invoiceDate: past, amount: 1000, unattributed: 1000 },
    ]);
    expect((await run(byInvoice)).totals).toMatchObject({ settled: 1000, assignedToProducts: 0, unattributed: 1000 });
  });

  it('retains original estimates through credits and accruals, excludes voided Invoices and never infers a Product', async () => {
    const { run, post, sale, staff, customerId, past, middle, line, request } = await setup();
    const alex = await staff('AA', 5);
    const bo = await staff('BB', 2.5);
    const first = await sale(past, alex, 2);
    const second = await sale(middle, bo);

    await sale();
    await post('sales/credits', {
      invoiceId: first, creditDate: today, restockType: 'good_stock', lines: [{ productId: line.productId, qty: 1 }],
    });
    await post('workforce/commissions/accrue', { employeeId: alex, periodStart: past, periodEnd: past, accrualDate: today });
    expect((await run({ ...commission, presetName: 'commission_accruals' })).totals.total).toBe(50);
    expect((await run(bySeller, { customerIds: [customerId] })).rows).toMatchObject([
      { code: 'AA', count: 1, commission: 100, assignedToProducts: 0, unattributed: 100 },
      { code: 'BB', count: 1, commission: 25, assignedToProducts: 0, unattributed: 25 },
    ]);
    expect((await run(commission)).rows).toEqual([{ count: 2, commission: 125, assignedToProducts: 0, unattributed: 125 }]);
    expect((await run(commission, { salespersonId: bo })).totals).toEqual({ total: 25, assignedToProducts: 0, unattributed: 25 });
    expect((await run(bySeller, { partyId: crypto.randomUUID() })).rows).toEqual([]);
    expect((await run(bySeller, { customerIds: [crypto.randomUUID()] })).rows).toEqual([]);
    expect((await run(bySeller, { fromDate: middle })).rows).toMatchObject([{ code: 'BB', commission: 25 }]);
    await post('sales/invoices/' + second + '/void', { voidDate: today, reason });
    expect((await run(commission, { fromDate: middle })).rows).toEqual([]);

    for (const report of [bySeller, commission, recovery, byInvoice]) {
      expect((await request('reports/run', { ...report, productId: line.productId })).status).toBe(400);
    }
  });

  it('requires sales or both document permissions for recovery and workforce access for estimates', async () => {
    const { orgId } = await setup();
    const input = { organizationId: orgId, basis: 'accrual', dataset: 'sales', actorRole: 'clerk' } as const;
    const read = (report: typeof recovery, ...keys: string[]) => executeReportEngine(db, {
      ...input, ...report, actorPermissions: Object.fromEntries(keys.map(key => [key, ['view']])),
    });

    await expect(read(recovery, 'expenses')).rejects.toThrow(/Invoice recovery/);
    await expect(read(byInvoice, 'sales_invoices')).rejects.toThrow(/Invoice recovery/);
    await expect(read(recovery, 'tranche_receipts')).rejects.toThrow(/Invoice recovery/);
    await expect(read(byInvoice, 'sales_reports')).resolves.toMatchObject({ rows: [] });
    await expect(read(recovery, 'tranche_receipts', 'sales_invoices')).resolves.toMatchObject({ rows: [] });
    await expect(read(bySeller, 'sales_reports')).rejects.toThrow(/Workforce reports/);
    await expect(read(commission, 'expenses')).rejects.toThrow(/Workforce reports/);
    await expect(read(commission, 'workforce_reports')).resolves.toMatchObject({ rows: [] });
  });
});
