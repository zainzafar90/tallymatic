import { describe, expect, it } from 'vitest';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { executeReportEngine } from '../modules/reports/report-runner.service.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const customer = 'sales_register';
const supplier = 'purchase_payables';
const party = 'party_statements';

async function setup() {
  const f = await shop();
  const post = async (path: string, data: object) => {
    const response = await f.request(path, data);

    expect(response.status, await response.clone().text()).toBe(201);

    return response;
  };
  const run = async (engineId: string, presetName: string, filters = {}) => {
    const response = await f.request('reports/run', { engineId, presetName, ...filters });

    expect(response.status, await response.clone().text()).toBe(200);

    return (await response.json() as { report: ReportExecutionResult }).report;
  };

  return { ...f, post, run };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Party and purchase reports', () => {
  it('includes only the selected linked accounts in the combined balance, from either side', async () => {
    const { customerId, orgId, line, post, run, request } = await setup();
    const created = await post('masters/suppliers', { accountNumber: 'SUP2', businessName: 'Second Supplier', termDays: 30 });
    const { supplier } = await created.json() as { supplier: { id: string } };
    const linked = await request('masters/customers/' + customerId, { linkedSupplierId: supplier.id }, crypto.randomUUID(), 'PATCH');

    expect(linked.status).toBe(200);
    await post('sales/invoices', { customerId, invoiceDate: today, lines: [{ ...line, unitPriceMajor: '100' }] });
    await post('purchases/bills', {
      supplierId: supplier.id, billDate: today, lines: [{ productId: line.productId, qty: 1, unitCostMajor: '40' }],
    });

    for (const partyId of [customerId, supplier.id]) {
      const summary = await run(party, 'combined_summary', { partyId });

      expect(summary.rows).toMatchObject([{ role: 'Customer', netBalance: 100 }, { role: 'Supplier', netBalance: -40 }]);
      expect(summary.totals.grandTotal).toBe(60);
    }

    const hidden = await executeReportEngine(db, {
      organizationId: orgId, engineId: party, presetName: 'combined_summary', partyId: customerId,
      actorRole: 'clerk', actorPermissions: { customers: ['view'] }, hideCostAndMargin: true, basis: 'accrual', dataset: 'sales',
    });

    expect(hidden.rows).toMatchObject([{ role: 'Customer', netBalance: 100 }]);
    expect(hidden.totals.grandTotal).toBe(100);
  });

  it.each(['customer_statement', 'combined_statement'])('shows the credit before the cash refund on %s', async preset => {
    const { customerId, past, line, post, run } = await setup();
    const sale = await post('sales/invoices', {
      customerId, invoiceDate: past, lines: [{ ...line, unitPriceMajor: '30' }],
      inlineReceipt: { amountMajor: '30', paymentMode: 'cash' },
    });
    const { invoiceId } = await sale.json() as { invoiceId: string };

    await post('sales/credits', {
      invoiceId, creditDate: today, restockType: 'good_stock', refundMode: 'cash_refund', lines: [{ productId: line.productId, qty: 1 }],
    });

    const report = await run(party, preset, { partyId: customerId, fromDate: today });

    expect(report.rows).toMatchObject([{ type: 'SC', credit: 30, balance: -30 }, { type: 'RSR', debit: 30, balance: 0 }]);
    expect(report.totals.grandTotal).toBe(0);
  });

  it('keeps document totals once across receipts and statement lines and ties balances to the ledger', async () => {
    const { run, customerId, past, post, line, request } = await setup();
    const sale = await post('sales/invoices', {
      customerId, invoiceDate: past, lines: [line, { ...line, unitPriceMajor: '120.21' }],
    });
    const { invoiceId } = await sale.json() as { invoiceId: string };

    for (const amountMajor of ['110.01', '10.02']) {
      await post('sales/tranches', {
        customerId, invoiceId, paymentDate: today, amountMajor,
        paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
      });
    }

    const report = await run(customer, 'sales_recovery_customer', { customerIds: [customerId] });

    expect(report.rows).toMatchObject([{ total: 1120.21, allocated: 110.01 }, { total: null, allocated: 10.02 }]);
    expect(report.totals).toEqual({ count: 1, total: 1120.21 });
    expect((await run(customer, 'sales_recovery_date', { fromDate: today })).rows).toEqual([]);
    const summary = await run(party, 'customer_statement', { partyId: customerId, fromDate: today });

    expect(summary.rows).toMatchObject([{ brought: 1120.21 }, { balance: 1010.2 }, { balance: 1000.18 }]);
    expect(summary.totals).toEqual({ debit: 0, credit: 120.03, grandTotal: 1000.18 });
    const detail = await run(party, 'customer_statement_detail');

    expect(detail.rows.slice(0, 2)).toMatchObject([{ amount: 1000, debit: 1120.21 }, { amount: 120.21, debit: null }]);
    const ledger = await request('sales/customers/' + customerId + '/statement');
    const { closingBalance } = await ledger.json() as { closingBalance: number };

    expect(detail.totals.grandTotal).toBe(closingBalance);
    expect((await run(party, 'customer_outstanding', { customerIds: [crypto.randomUUID()] })).rows).toEqual([]);
    expect((await run(party, 'customer_outstanding', { toDate: past })).rows).toMatchObject([{ amount: 1120.21 }]);
    expect((await run(party, 'customer_outstanding')).rows).toMatchObject([{ amount: 1000.18 }]);
    expect((await run(party, 'customer_statement_detail', { partyId: crypto.randomUUID() })).rows).toEqual([]);
    const csv = await request('reports/export', { engineId: party, presetName: 'customer_statement', fromDate: today, format: 'csv' });

    expect(await csv.text()).toContain('1000.18');
  });

  it('shows stock and expense lines separately and includes supplier opening debit or credit in running balances', async () => {
    const { supplierId, post, run, line, request } = await setup();

    await post('purchases/bills', {
      supplierId, billDate: today, lines: [{ productId: line.productId, qty: 2, unitCostMajor: '100.11' }],
      expenseLines: [{ accountCode: NOMINAL_CODES.OPERATING_EXPENSE, description: 'Freight', amountMajor: '10.05', taxRatePct: 0 }],
    });
    const bills = await run(supplier, 'bills_detail_supplier', { fromDate: today });

    expect(bills.rows).toMatchObject([{ qty: 2, amount: 200.22, total: 210.27 }, { product: 'Freight', amount: 10.05, total: null }]);
    expect((await run(supplier, 'bills_products_summary')).rows).toMatchObject([{ count: 2, qty: 14, amount: 2600.22 }]);
    expect((await run(supplier, 'bills_products_detail', { productId: crypto.randomUUID() })).rows).toEqual([]);
    expect((await run(supplier, 'bills_products_date', { fromDate: today })).rows).toMatchObject([{ qty: 2 }]);
    const activity = await run(party, 'supplier_statement_detail', { partyId: supplierId, fromDate: today });

    expect(activity.rows).toMatchObject([{ brought: 2400 }, { balance: 2610.27 }, { description: 'Freight' }]);
    const ledger = await request('purchases/suppliers/' + supplierId + '/statement');
    const { closingBalance } = await ledger.json() as { closingBalance: number };

    expect(activity.totals.grandTotal).toBe(closingBalance);
  });

  it('reports posted supplier service amounts without inventing stock quantities', async () => {
    const { post, supplierId, run } = await setup();
    const service = await post('masters/products', {
      code: 'LAB', name: 'Labour', productType: 'service', salePriceMajor: '500', purchaseCostMajor: '300',
    });
    const { product } = await service.json() as { product: { id: string } };

    await post('purchases/bills', {
      supplierId, billDate: today, lines: [{ productId: product.id, qty: 2, unitCostMajor: '100.11' }],
    });

    expect((await run(supplier, 'bills_products_summary', { productId: product.id })).rows)
      .toMatchObject([{ code: 'LAB', qty: null, amount: 200.22 }]);
  });

  it('retains the posted foreign bill value when the unit cost rounds differently', async () => {
    const { post, supplierId, run, line } = await setup();

    await post('purchases/bills', {
      supplierId, billDate: today, currencyCode: 'USD', exchangeRate: '278.50000000',
      lines: [{ productId: line.productId, qty: 2, unitCostMajor: '1.01', taxRatePct: 0 }],
    });

    const detail = await run(supplier, 'bills_detail', { fromDate: today });

    expect(detail.rows).toMatchObject([{ qty: 2, amount: 562.57, total: 562.57 }]);
    expect((await run(supplier, 'bills_products_summary', { fromDate: today })).totals).toMatchObject({ total: 562.57 });
  });

  it('isolates imported customer and supplier balances from transaction registers', async () => {
    const { post, run, past } = await setup();

    await post('platform/import', {
      entityType: 'customer_opening_balances', entryDate: today,
      csvText: 'accountNumber,invoiceNo,invoiceDate,dueDate,amount,divisionCode\nCUS1,OLD1,' + past + ',' + today + ',11.22,GEN',
    });
    await post('platform/import', {
      entityType: 'supplier_opening_balances', entryDate: today,
      csvText: 'accountNumber,billNo,billDate,dueDate,amount,divisionCode\nSUP1,OLD2,' + past + ',' + today + ',33.44,GEN',
    });
    expect((await run(customer, 'sales_opening', { toDate: past })).rows).toMatchObject([{ reference: 'OLD1', total: 11.22 }]);
    expect((await run(supplier, 'bills_opening')).rows).toMatchObject([{ reference: 'OLD2', total: 33.44 }]);
    expect((await run(customer, 'sales_by_date')).rows).toEqual([]);
    expect((await run(supplier, 'bills_by_date')).totals).toEqual({ count: 1, total: 2400 });
  });

  it('limits party directories and statement access', async () => {
    const { run, orgId } = await setup();

    expect((await run(party, 'customer_directory', { status: 'inactive' })).rows).toEqual([]);
    expect((await run(party, 'customer_directory')).rows).toMatchObject([{ account: 'CUS1', days: 30 }]);
    expect((await run(party, 'supplier_directory', { status: 'active' })).rows).toMatchObject([{ account: 'SUP1', days: 30 }]);

    const input = { organizationId: orgId, engineId: party, dataset: 'sales', basis: 'accrual' } as const;

    for (const presetName of ['supplier_directory', 'customer_directory', 'supplier_statement', 'customer_statement_detail']) {
      await expect(executeReportEngine(db, { ...input, presetName, actorPermissions: { general_reports: ['view'] } }))
        .rejects.toThrow(/Party report/);
    }

    await expect(executeReportEngine(db, {
      ...input, presetName: 'supplier_statement_detail', hideCostAndMargin: true, actorPermissions: { suppliers: ['view'] },
    })).rejects.toThrow(/Cost and margin/);
  });
});
