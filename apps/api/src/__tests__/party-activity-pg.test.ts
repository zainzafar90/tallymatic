import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, organizations, withTenantTx } from '@tezaccount/db';
import { goodsReceiptFixture } from './goods-receipt.fixture.js';
import { executeReportEngine } from '../modules/reports/report-runner.service.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const engineId = 'party_statements';

async function fixture() {
  const f = await shop();
  const run = async (presetName: string, filters = {}) => {
    const response = await f.request('reports/run', { engineId, presetName, ...filters });

    expect(response.status, await response.clone().text()).toBe(200);

    return (await response.json() as { report: ReportExecutionResult }).report;
  };
  const invoice = await f.request('sales/invoices', {
    customerId: f.customerId, invoiceDate: today, lines: [f.line, { ...f.line, unitPriceMajor: '123.45' }],
  });

  expect(invoice.status, await invoice.clone().text()).toBe(201);

  const { invoiceId } = await invoice.json() as { invoiceId: string };

  return { ...f, run, invoiceId };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Party activity and combined statements', () => {
  it('excludes only zero role balances at the cutoff in the result and export', async () => {
    const { request, run, past } = await fixture();
    const presetName = 'combined_summary';
    const filters = { toDate: past, excludeZero: true };

    expect((await run(presetName, { toDate: past })).totals).toEqual({ parties: 2, grandTotal: -2400 });
    const filtered = await run(presetName, filters);

    expect(filtered.rows).toMatchObject([{ role: 'Supplier', netBalance: -2400 }]);
    expect(filtered.totals).toEqual({ parties: 1, grandTotal: -2400 });
    expect(await run('customer_summary', filters)).toMatchObject({ emptyReason: 'empty_period', rows: [], totals: { parties: 0 } });
    expect((await run('customer_summary', { excludeZero: true })).rows).toMatchObject([{ netBalance: 1123.45 }]);
    expect((await run('supplier_summary', filters)).rows).toMatchObject([{ netBalance: -2400 }]);
    expect((await request('reports/run', { engineId, presetName: 'customer_activity', ...filters })).status).toBe(400);

    const file = await request('reports/export', { engineId, presetName, ...filters, format: 'csv' });
    const csv = await file.text();

    expect(file.status).toBe(200);
    expect(csv).toContain('SUP1');
    expect(csv).not.toContain('CUS1');
  });

  it('scopes each balance summary to selected parties and rejects mismatched filters', async () => {
    const { request, run, customerId, supplierId } = await fixture();
    const customerIds = [crypto.randomUUID(), customerId];
    const supplierIds = [supplierId, crypto.randomUUID()];

    expect((await run('customer_summary', { customerIds })).rows).toMatchObject([{ code: 'CUS1' }]);
    expect((await run('supplier_summary', { supplierIds })).rows).toMatchObject([{ code: 'SUP1' }]);
    expect((await run('customer_summary', { customerIds: [crypto.randomUUID()] })).rows).toEqual([]);
    expect((await run('supplier_summary', { supplierIds: [crypto.randomUUID()] })).rows).toEqual([]);
    expect((await request('reports/run', { engineId, presetName: 'supplier_summary', customerIds })).status).toBe(400);
    expect((await request('reports/run', { engineId, presetName: 'customer_summary', supplierIds })).status).toBe(400);
  });

  it('includes linked activity in either direction, respects cutoffs and counts each voucher amount once', async () => {
    const { request, customerId, supplierId, run, past, invoiceId } = await fixture();
    const range = { fromDate: today, toDate: today };

    expect((await run('combined_activity')).rows).toHaveLength(2);
    expect((await request('masters/customers/' + customerId, {
      linkedSupplierId: supplierId, customFields: ['Trade', '', '', ''],
    }, crypto.randomUUID(), 'PATCH')).status).toBe(200);

    expect((await request('masters/suppliers/' + supplierId, {
      customFields: ['Vendor', '', '', ''],
    }, crypto.randomUUID(), 'PATCH')).status).toBe(200);

    const fields = (values: string[]) => ({ masterFields: [values, [], [], []] });

    expect((await run('combined_statement_detail', fields(['Trade']))).totals.grandTotal).toBe(1123.45);
    expect((await run('combined_statement', fields(['Vendor']))).totals.grandTotal).toBe(-2400);
    expect((await run('combined_activity', fields(['Vendor', 'Trade']))).rows).toMatchObject([{ balance: -1276.55 }]);
    expect((await run('combined_activity', fields(['None']))).rows).toEqual([]);
    expect((await run('combined_summary', fields(['Trade']))).rows).toMatchObject([{ role: 'Customer', netBalance: 1123.45 }]);
    expect((await run('combined_summary', { ...fields(['Trade']), partyId: customerId })).totals.grandTotal).toBe(1123.45);
    expect((await run('combined_summary', { ...fields(['Trade']), partyId: supplierId })).rows).toEqual([]);

    const detail = await run('combined_statement_detail', { ...range, partyId: supplierId, includeOpening: true });

    expect(detail.rows).toMatchObject([
      { brought: -2400, balance: -2400, groupTotal: -1276.55 },
      { role: 'Customer', qty: 1, amount: 1000, debit: 1123.45, balance: -1276.55, groupTotal: null },
      { role: 'Customer', qty: 1, amount: 123.45, debit: null, balance: null, groupTotal: null },
    ]);
    expect(detail.totals).toMatchObject({ debit: 1123.45, credit: 0, grandTotal: -1276.55 });

    const complete = await run('combined_statement_detail', { partyId: customerId });

    expect(complete.rows[0]).toMatchObject({ role: 'Supplier', credit: 2400, qty: 12, amount: 2400 });
    expect(complete.totals).toMatchObject({ debit: 1123.45, credit: 2400, grandTotal: -1276.55 });
    expect((await run('combined_statement', range)).totals.grandTotal).toBe(1123.45);
    expect((await run('combined_statement', { partyId: crypto.randomUUID() })).rows).toEqual([]);
    expect((await run('combined_activity', { toDate: past })).rows).toMatchObject([{ debit: 0, credit: 2400, balance: -2400 }]);
    expect((await run('supplier_activity', { supplierIds: [supplierId], ...range })).rows).toMatchObject([{ brought: 2400, balance: 2400 }]);

    const contra = await request('banking/contra', { customerId, supplierId, contraDate: today, invoiceId, amountMajor: '100.05' });

    expect(contra.status, await contra.clone().text()).toBe(201);

    const activity = await run('combined_activity', range);

    expect(activity.rows).toMatchObject([{ brought: -2400, debit: 1223.5, credit: 100.05, movement: 1123.45, balance: -1276.55 }]);
    expect(activity.totals.grandTotal).toBe(-1276.55);
    expect((await run('supplier_activity', range)).rows).toMatchObject([{ debit: 100.05, balance: 2299.95 }]);
    expect((await run('customer_activity', { customerIds: [customerId], ...range })).rows).toMatchObject([{ credit: 100.05, balance: 1023.4 }]);
    expect((await run('customer_activity', { masterFields: [['Other'], [], [], []] })).rows).toEqual([]);
    expect((await run('customer_activity', { customerIds: [crypto.randomUUID()] })).rows).toEqual([]);

    const sorted = await run('combined_statement_detail', { sort: { key: 'amount', direction: 'asc' } });

    expect(sorted.rows.filter(r => r.groupTotal !== null)).toHaveLength(1);
    expect(sorted.rows[0]?.groupTotal).toBe(-1276.55);
    expect((await request('reports/export', { engineId, presetName: 'combined_statement_detail', format: 'csv' })).status).toBe(200);
  });

  it('follows reverse links without matching unrelated names and filters invoiced activity before totals', async () => {
    const { run, customerId, supplierId, request, line, past } = await fixture();

    expect((await request('masters/suppliers/' + supplierId, { linkedCustomerId: customerId }, crypto.randomUUID(), 'PATCH')).status).toBe(200);
    expect((await run('combined_activity', { partyId: customerId })).rows).toMatchObject([{ balance: -1276.55 }]);
    expect((await run('combined_summary', { partyId: customerId })).totals.grandTotal).toBe(-1276.55);
    expect((await run('combined_summary', { partyId: supplierId, toDate: past })).totals.grandTotal).toBe(-2400);

    const variant = 'customer_invoice_statement_detail';
    const sales = await run(variant, { customerIds: [customerId], docType: 'SI', productId: line.productId });

    expect(sales.rows).toMatchObject([{ amount: 1000, balance: 1000 }, { amount: 123.45, balance: 1123.45 }]);
    expect(sales.totals).toMatchObject({ grandTotal: 1123.45 });
    expect((await run(variant, { docType: 'SC' })).rows).toEqual([]);
    expect((await run(variant, { toDate: past })).rows).toEqual([]);
    expect((await run(variant, { categoryId: crypto.randomUUID() })).rows).toEqual([]);
    expect((await run(variant, { customerIds: [crypto.randomUUID()] })).rows).toEqual([]);
  });

  it('signs fractional credit quantities and applies the statement cutoff before a later credit', async () => {
    const { run, customerId, line, request, past } = await fixture();
    const sale = await request('sales/invoices', { customerId, invoiceDate: past, lines: [line] });
    const { invoiceId } = await sale.json() as { invoiceId: string };
    const credit = await request('sales/credits', {
      invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ productId: line.productId, qty: 0.25 }],
    });

    expect(credit.status, await credit.clone().text()).toBe(201);

    const details = await run('combined_statement_detail', { partyId: customerId, fromDate: today });
    const credits = await run('customer_invoice_statement_detail', { docType: 'SC' });

    expect(details.rows).toContainEqual(expect.objectContaining({ qty: -0.25, amount: -250, credit: 250 }));
    expect(credits.rows).toMatchObject([{ qty: -0.25, amount: -250, balance: -250 }]);
    expect((await run('customer_activity', { toDate: past })).totals.grandTotal).toBe(1000);
    expect((await run('customer_activity')).totals.grandTotal).toBe(1873.45);
  });

  it.each([['KWD', 1.235], ['JPY', 1235]] as const)('formats %s amounts separately from quantities', async (baseCurrency, value) => {
    const f = await goodsReceiptFixture();

    await withTenantTx(f.db, f.organizationId, async tx => {
      await tx.update(organizations).set({ baseCurrency }).where(eq(organizations.id, f.organizationId));
      await tx.update(accounts).set({ currencyCode: baseCurrency }).where(eq(accounts.organizationId, f.organizationId));
    });

    const purchase = await f.post('bills', {
      supplierId: f.supplierId, billDate: f.date, lines: [{ productId: f.productId, qty: 1, unitCostMinor: '1235' }],
    });

    expect(purchase.status, await purchase.clone().text()).toBe(201);

    const combined = await executeReportEngine(f.db, {
      organizationId: f.organizationId, actorRole: 'owner', engineId, presetName: 'combined_statement_detail',
      basis: 'accrual', dataset: 'sales', partyId: f.supplierId,
    });

    expect(combined.rows).toMatchObject([{ qty: 1, credit: value, amount: value, balance: -value }]);
    expect(combined.totals.grandTotal).toBe(-value);

    const summary = await executeReportEngine(f.db, {
      organizationId: f.organizationId, actorRole: 'owner', engineId, presetName: 'combined_summary',
      basis: 'accrual', dataset: 'sales', partyId: f.supplierId,
    });

    expect(summary.rows).toMatchObject([{ payable: value, netBalance: -value }]);
    expect(summary.totals.grandTotal).toBe(-value);
  });

  it('requires both statement permissions and cost visibility before combining sides', async () => {
    const { orgId } = await shop();
    const run = (presetName: string, actorPermissions: Record<string, string[]>, hideCostAndMargin = false) => executeReportEngine(db, {
      organizationId: orgId, engineId, presetName, actorPermissions, hideCostAndMargin, basis: 'accrual', dataset: 'sales',
    });
    const customer = { sales_invoices: ['view'] };
    const supplier = { suppliers: ['view'] };

    for (const variant of ['combined_statement', 'combined_statement_detail', 'combined_activity']) {
      await expect(run(variant, customer)).rejects.toThrow(/Party report/);
      await expect(run(variant, supplier)).rejects.toThrow(/Party report/);
      await expect(run(variant, { ...customer, ...supplier }, true)).rejects.toThrow(/Cost and margin/);
    }

    await expect(run('customer_activity', supplier)).rejects.toThrow(/Party report/);
    await expect(run('supplier_activity', customer)).rejects.toThrow(/Party report/);
    await expect(run('customer_invoice_statement_detail', supplier)).rejects.toThrow(/Party report/);
  });
});
