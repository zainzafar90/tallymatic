import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { accounts, supplierBills, withTenantTx } from '@tezaccount/db';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { executeReportEngine } from '../modules/reports/report-runner.service.js';
import { db, shop, today } from './workflow-shop.fixture.js';

async function setup() {
  const fixture = await shop();
  const { request } = fixture;

  async function post<T>(path: string, data: object) {
    const res = await request(path, data);

    expect(res.status, await res.clone().text()).toBe(201);

    return await res.json() as T;
  }

  async function run(engineId: string, presetName: string, filters = {}) {
    const res = await request('reports/run', { engineId, presetName, ...filters });

    expect(res.status, await res.clone().text()).toBe(200);

    return (await res.json() as { report: ReportExecutionResult }).report;
  }

  return { ...fixture, run, post };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Report detail and grouped totals', () => {
  it('links sales order, dispatch, invoice, credit and allocation through signed detail and aging', async () => {
    const { customerId, line, request, past, run, post } = await setup();
    const order = { docDate: past, customerId, lines: [{ ...line, qty: 3 }] };

    await post('sales/pipeline', { ...order, docType: 'SQ' });
    const { document } = await post<{ document: { id: string } }>('sales/pipeline', { ...order, docType: 'SO' });

    expect((await run('order_pipeline', 'sq_pending')).rows).toMatchObject([{ type: 'SQ', total: 3000 }]);
    expect((await run('order_pipeline', 'so_pending')).rows).toMatchObject([{ type: 'SO', open: 3, unbilled: 0 }]);
    await post('sales/orders/' + document.id + '/dispatch', { docDate: past });
    expect((await run('order_pipeline', 'so_pending')).rows).toMatchObject([{ open: 0, unbilled: 3 }]);
    expect((await run('fulfillment_notes', 'gdn_pending_location')).rows).toMatchObject([{ code: 'SKU1', open: 3 }]);
    expect((await run('fulfillment_notes', 'gdn_register', { fromDate: today })).rows).toEqual([]);

    const { invoiceId } = await post<{ invoiceId: string }>('sales/orders/' + document.id + '/invoice', { invoiceDate: past });

    expect((await run('order_pipeline', 'so_pending')).rows).toEqual([]);
    expect((await run('fulfillment_notes', 'gdn_pending')).rows).toEqual([]);
    expect((await run('fulfillment_notes', 'gdn_detail')).rows).toMatchObject([{ billed: 3, open: 0, source: expect.any(String) }]);

    await post('sales/tranches', {
      customerId, invoiceId, paymentDate: today, amountMajor: '1000.09',
      paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
    });
    await post('sales/tranches', {
      customerId, paymentDate: today, amountMajor: '3.02', holdAsAdvance: true,
      paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
    });
    await post('sales/credits', { invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ productId: line.productId, qty: 1 }] });

    const recovery = 'receivables_aging';

    expect((await run('cash_bank_reconciliation', 'bank_sales_receipts', { partyId: customerId })).totals).toMatchObject({ total: 1003.11 });
    expect((await run('cash_bank_reconciliation', 'bank_sales_receipts', { partyId: crypto.randomUUID() })).rows).toEqual([]);
    expect((await run(recovery, 'receipts_by_customer')).rows).toMatchObject([{ count: 2, total: 1003.11, unallocated: 3.02 }]);
    expect((await run(recovery, 'receipts_unallocated')).rows).toMatchObject([{ total: 3.02 }]);
    expect((await run(recovery, 'receipts_allocations')).rows).toMatchObject([{ amount: 1000.09 }]);
    expect((await run(recovery, 'aged_debtors_detail', { toDate: past })).rows).toMatchObject([{ balance: 3000 }]);
    expect((await run(recovery, 'aged_debtors_detail', { toDate: today })).rows).toMatchObject([{ balance: 999.91 }]);
    expect((await run('sales_register', 'sales_customer_products')).rows).toMatchObject([{ product: 'Display', qty: 2, total: 2000 }]);
    expect((await run('sales_register', 'sales_party_lines')).rows).toMatchObject([{ lines: 1, qty: -1 }, { lines: 1, qty: 3 }]);
    expect((await run('sales_register', 'sales_invoice_lines')).rows).toContainEqual(expect.objectContaining({ qtyUom: 3, unitPrice: 1000 }));
    expect((await run('sales_register', 'sales_partial')).rows).toMatchObject([{ balance: 999.91 }]);

    const input = { engineId: 'sales_register', presetName: 'sales_detail', productId: line.productId, sort: { key: 'total', direction: 'desc' } };

    expect((await run(input.engineId, input.presetName, input)).rows).toMatchObject([{ total: 3000 }, { total: -1000 }]);
    const csv = await request('reports/export', { ...input, format: 'csv' });

    expect((await csv.text()).split('\r\n').slice(1).map(r => r.split(',').at(-1))).toEqual(['3000', '-1000']);

    for (const filter of [{ sort: { key: 'bad', direction: 'asc' } }, { fromDate: today, toDate: past }, { status: 'voided' }]) {
      expect((await request('reports/export', { ...input, ...filter, format: 'csv' })).status).toBe(400);
    }
  });

  it('nets Supplier Credits and excludes other Suppliers and dates before grouping', async () => {
    const { supplierId, line, orgId, post, run, past } = await setup();
    const [bill] = await withTenantTx(db, orgId, tx => tx.select().from(supplierBills));
    const engine = 'purchase_payables';

    await post('purchases/credits', {
      supplierId, billId: bill?.id, creditDate: today, productId: line.productId, qty: 1, reason: 'Return unit',
    });
    await post('banking/vouchers', {
      docType: 'ER', voucherDate: today, amountMajor: '500', bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
      offsetAccountCode: NOMINAL_CODES.SALES_INCOME, memo: 'Receipt',
    });
    await post('purchases/payments', {
      supplierId, billId: bill?.id, paymentDate: today, amountMajor: '123.45',
      paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
    });

    expect((await run('cash_bank_reconciliation', 'bank_supplier_payments', { partyId: supplierId })).totals).toMatchObject({ total: -123.45 });
    expect((await run('cash_bank_reconciliation', 'bank_supplier_payments', { partyId: crypto.randomUUID() })).rows).toEqual([]);
    expect((await run(engine, 'bills_detail', { fromDate: today })).rows).toMatchObject([{ qty: -1, amount: -200 }]);
    expect((await run(engine, 'bills_products_summary')).rows).toMatchObject([{ qty: 11, amount: 2200 }]);
    expect((await run(engine, 'bills_payment_date')).rows).toMatchObject([{ total: -200, allocated: null }, { total: 2400, allocated: 123.45 }]);
    expect((await run(engine, 'bills_summary', { supplierIds: [supplierId] })).rows)
      .toMatchObject([{ dimension: 'Supplier One', documents: 2, total: 2200, balance: 2076.55 }]);
    expect((await run(engine, 'bills_daily', { supplierIds: [crypto.randomUUID()] })).rows).toEqual([]);
    expect((await run(engine, 'bills_by_date', { fromDate: today })).rows).toMatchObject([{ total: -200, subtotal: -200 }]);
    expect((await run(engine, 'bills_daily', { fromDate: today })).rows).toMatchObject([{ total: -200 }]);
    expect((await run(engine, 'bills_daily', { docType: 'VI' })).rows).toMatchObject([{ total: 2400 }]);
    expect((await run(engine, 'bills_partial')).rows).toMatchObject([{ balance: 2076.55 }]);
    expect((await run(engine, 'payments_allocations')).rows).toMatchObject([{ amount: 123.45 }]);
    expect((await run(engine, 'aged_creditors_detail', { toDate: past })).rows).toMatchObject([{ balance: 2400 }]);
    expect((await run(engine, 'aged_creditors_detail')).rows).toMatchObject([{ balance: 2076.55 }]);
  });

  it('uses posted bank legs for each period and statement cutoffs for reconciliation', async () => {
    const { request, orgId, post, run, past, customerId } = await setup();
    const engine = 'cash_bank_reconciliation';
    const bankAccountCode = NOMINAL_CODES.CURRENT_BANK;
    const [bank] = await withTenantTx(db, orgId, tx => tx.select().from(accounts).where(eq(accounts.code, bankAccountCode)));
    const bankAccountId = bank?.id;

    await post('banking/vouchers', {
      docType: 'ER', voucherDate: past, amountMajor: '201.03', bankAccountCode, offsetAccountCode: NOMINAL_CODES.SALES_INCOME, memo: 'Other receipt',
    });
    await post('banking/transfers', { fromAccountCode: bankAccountCode, toAccountCode: NOMINAL_CODES.CASH_ON_HAND, amountMajor: '200', transferDate: today });
    await post('banking/pdcs', {
      direction: 'PDCR', partyId: customerId, amountMajor: '10.11', chequeNumber: 'CHK89', issuingBankName: 'Bank',
      bankAccountCode, chequeDate: today, depositDate: today,
    });
    const recon = await request('banking/accounts/' + bankAccountId + '/reconciliation');
    const { unreconciledLines } = await recon.json() as { unreconciledLines: Array<{ id: string; voucherType: string }> };

    await post('banking/reconciliations', {
      bankAccountId, statementDate: today, statementBalanceMajor: '201.03',
      reconciledLineIds: unreconciledLines.filter(l => l.voucherType === 'ER').map(l => l.id),
    });
    expect((await run(engine, 'bank_balances', { bankAccountId, toDate: past })).rows).toMatchObject([{ bookBalance: 201.03 }]);
    expect((await run(engine, 'bank_balances', { bankAccountId })).rows).toMatchObject([{ bookBalance: 1.03 }]);
    expect((await run(engine, 'bank_by_type', { bankAccountId, fromDate: today })).rows).toMatchObject([{ net: -200 }]);
    expect((await run(engine, 'bank_activity_summary', { bankAccountId })).rows).toMatchObject([{ net: 1.03 }]);
    const [cash] = await withTenantTx(db, orgId, tx => tx.select().from(accounts).where(eq(accounts.code, NOMINAL_CODES.CASH_ON_HAND)));
    const grouped = { fromDate: today, includeOpening: true, includePending: true, bankAccountIds: [bankAccountId], bankDisplay: 'code' };
    const summary = await run(engine, 'bank_grouped', grouped);

    expect(summary.rows).toEqual([{ group: bankAccountCode, opening: 201.03, closing: 1.03, moneyIn: 0, moneyOut: 200, net: -200, pendingPdcs: 1 }]);
    expect(summary.totals).toMatchObject({ count: 1, total: -200 });
    expect((await run(engine, 'bank_grouped', { bankAccountIds: [crypto.randomUUID()] })).rows).toEqual([]);
    expect((await run(engine, 'bank_grouped', { bankAccountId, toDate: past, includePending: true })).rows)
      .toMatchObject([{ net: 201.03, pendingPdcs: 0 }]);
    const both = { ...grouped, bankAccountIds: [bankAccountId, cash?.id, bankAccountId] };

    expect((await run(engine, 'bank_grouped', { ...both, bankGroup: 'section' })).totals).toMatchObject({ total: 0, count: 2 });
    expect((await run(engine, 'bank_grouped', both)).rows).toHaveLength(2);
    expect((await request('reports/run', { engineId: engine, presetName: 'bank_grouped', ...grouped, bankAccountId })).status).toBe(400);
    expect((await request('reports/run', { engineId: engine, presetName: 'bank_activity', bankGroup: 'section' })).status).toBe(400);
    const csv = await request('reports/export', { ...grouped, engineId: engine, presetName: 'bank_grouped', format: 'csv' });

    expect(csv.status).toBe(200);
    expect(await csv.text()).toContain('201.03');
    const cashEntries = await run('ledger_activity', 'nominal_activities', { nominalIds: [bankAccountId], basis: 'cash' });

    expect(cashEntries.rows).toMatchObject([{ debit: 201.03 }, { credit: 200 }]);
    expect((await run(engine, 'bank_reconciled', { bankAccountId, toDate: past })).rows).toEqual([]);
    expect((await run(engine, 'bank_reconciled', { bankAccountId })).rows).toMatchObject([{ moneyIn: 201.03 }]);
    expect((await run(engine, 'bank_unreconciled', { bankAccountId })).rows).toMatchObject([{ moneyOut: 200 }]);
    expect((await run(engine, 'bank_reconciliation', { bankAccountId })).rows).toMatchObject([{ matched: 1, difference: 0 }]);
    expect((await run(engine, 'pdc_customer', { partyId: customerId })).rows).toMatchObject([{ amount: 10.11 }]);
    expect((await run(engine, 'pdc_customer', { status: 'cleared' })).rows).toEqual([]);
    expect((await run(engine, 'pdc_register', { toDate: past })).rows).toEqual([]);
    expect((await run(engine, 'bank_transfers')).totals).toMatchObject({ count: 2, total: 0 });

    await expect(executeReportEngine(db, {
      engineId: engine, presetName: 'bank_reconciled', basis: 'accrual', dataset: 'sales', organizationId: orgId,
      actorPermissions: { bank_reports: ['view'], cost_visibility: ['view'] },
    })).rejects.toThrow(/bank_reconciliation/);
  });
});
