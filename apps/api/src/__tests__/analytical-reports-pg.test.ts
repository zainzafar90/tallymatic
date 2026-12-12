import { describe, expect, it } from 'vitest';
import { accounts, supplierBills, withTenantTx } from '@tezaccount/db';
import { ANALYTICAL_PRESETS, resolveReportVariant } from '@tezaccount/shared';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { executeReportEngine } from '../modules/reports/report-runner.service.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const engineId = 'analytical_crosstab';

async function setup() {
  const f = await shop();
  const { request, past } = f;
  const period = { fromDate: past, toDate: today };

  async function read<T>(path: string, payload: object) {
    const res = await request(path, payload);

    expect(res.ok, await res.clone().text()).toBe(true);

    return await res.json() as T;
  }

  async function run(presetName: string, filters = {}) {
    const { report } = await read<{ report: ReportExecutionResult }>('reports/run', { engineId, presetName, ...period, ...filters });

    return report;
  }

  await read('platform/addons', { addonKey: 'addon_analytical', enabled: true });

  return { ...f, run, read };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Analytical report presets', () => {
  it('executes and exports all named sources independently of dataset and enforces report roles', async () => {
    const { run, request, orgId } = await setup();

    for (const { label, variant } of ANALYTICAL_PRESETS) {
      const result = await run(label, { dataset: 'bank' });

      expect(resolveReportVariant(engineId, result.presetName), label).toBe(variant);

      const csv = await request('reports/export', { engineId, presetName: variant, format: 'csv', locale: 'roman' });

      expect(csv.status, variant).toBe(200);
      expect(await csv.text()).toContain('Saal');
    }

    const base = { engineId, organizationId: orgId, actorRole: 'manager', basis: 'accrual', dataset: 'sales' } as const;

    for (const presetName of ['bills_products_pivot', 'purchase_orders_pivot', 'trade_products_pivot', 'payments_pivot', 'expenses_pivot']) {
      await expect(executeReportEngine(db, { ...base, presetName, hideCostAndMargin: true })).rejects.toThrow(/Cost and margin/);
    }

    for (const presetName of ['bills_pivot', 'sales_orders_pivot', 'profit_pivot', 'bank_payments_pivot']) {
      await expect(executeReportEngine(db, { ...base, presetName, actorPermissions: { cost_visibility: ['view'] } })).rejects.toThrow(/access|permission/);
    }

    for (const filter of [{ measureOne: 'wht' }, { measureTwo: 'amount' }, { docType: 'VI' }, { nominalId: crypto.randomUUID() }]) {
      expect((await request('reports/run', { engineId, presetName: 'sales_pivot', ...filter })).status).toBe(400);
    }
  });

  it('nets invoice and bill credit notes only in the selected date range and uses actual receipt and payment dates', async () => {
    const { run, read, orgId, line, past, customerId, supplierId } = await setup();
    const { productId } = line;
    const { invoiceId } = await read<{ invoiceId: string }>('sales/invoices', {
      customerId, invoiceDate: past, lines: [{ ...line, qty: 3 }],
    });
    const [bill] = await withTenantTx(db, orgId, tx => tx.select().from(supplierBills));
    const payment = { paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK, paymentDate: today };

    await read('sales/tranches', { customerId, invoiceId, amountMajor: '123.45', ...payment });
    await read('sales/credits', { invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ productId, qty: 1 }] });
    await read('purchases/credits', { supplierId, billId: bill?.id, creditDate: today, productId, qty: 1, reason: 'Return unit' });
    await read('purchases/payments', { supplierId, billId: bill?.id, amountMajor: '32.10', ...payment });

    const sales = 'sales_products_pivot';
    const purchases = 'bills_products_pivot';
    const dual = { measureOne: 'quantity', measureTwo: 'amount', productId, fromDate: today };

    expect((await run(sales, { ...dual, customerIds: [customerId] })).rows).toMatchObject([{ annual: -1 }, { annual: -1000 }]);
    expect((await run(purchases, { ...dual, supplierIds: [supplierId] })).rows).toMatchObject([{ annual: -1 }, { annual: -200 }]);
    expect((await run(sales, { docType: 'SI', measureOne: 'rate' })).rows).toMatchObject([{ annual: 1000, measureTwo: 3 }]);
    expect((await run(purchases, { docType: 'VI', measureOne: 'rate' })).rows).toMatchObject([{ annual: 200, measureTwo: 12 }]);
    expect((await run('bills_supplier_nominals_pivot', { fromDate: today, measureOne: 'net' })).rows).toMatchObject([{ annual: -200 }]);
    expect((await run('trade_products_pivot', { fromDate: today })).rows).toMatchObject([{ annual: -1000 }, { annual: -200 }]);
    expect((await run('sales_receipts_pivot', { fromDate: today })).rows).toMatchObject([{ annual: -1000 }, { annual: 123.45 }]);
    expect((await run('bills_payments_pivot', { fromDate: today })).rows).toMatchObject([{ annual: -200 }, { annual: 32.1 }]);
    expect((await run('sales_receipts_pivot', { partyId: crypto.randomUUID() })).rows).toEqual([]);
    expect((await run('bills_payments_pivot', { partyId: crypto.randomUUID() })).rows).toEqual([]);
    expect((await run('sales_receipts_pivot', { masterFields: [['Other'], [], [], []] })).rows).toEqual([]);
    expect((await run('bills_payments_pivot', { masterFields: [['Other'], [], [], []] })).rows).toEqual([]);
    expect((await run('sales_receipts_pivot', { customerIds: [crypto.randomUUID()] })).rows).toEqual([]);
    expect((await run('bills_payments_pivot', { supplierIds: [crypto.randomUUID()] })).rows).toEqual([]);
    expect((await run('receipts_pivot', { toDate: past })).rows).toEqual([]);
    expect((await run('payments_pivot', { toDate: past })).rows).toEqual([]);

    for (const variant of [sales, purchases]) {
      for (const key of ['partyId', 'categoryId', 'productId']) {
        expect((await run(variant, { [key]: crypto.randomUUID() })).rows).toEqual([]);
      }
    }
  });

  it('omits voided documents from product and party measures', async () => {
    const { run, read, orgId, customerId, line, past } = await setup();
    const { invoiceId } = await read<{ invoiceId: string }>('sales/invoices', { customerId, invoiceDate: past, lines: [line] });
    const [bill] = await withTenantTx(db, orgId, tx => tx.select().from(supplierBills));
    const voided = { voidDate: today, reason: 'Incorrect entry' };

    await read('sales/invoices/' + invoiceId + '/void', voided);
    await read('purchases/bills/' + bill?.id + '/void', voided);

    for (const variant of ['sales_products_pivot', 'bills_products_pivot', 'sales_pivot', 'bills_pivot', 'bills_nominals_pivot']) {
      expect((await run(variant)).rows).toEqual([]);
    }
  });

  it('excludes quotations, keeps rejected filters empty, and separates bank legs from voucher offsets', async () => {
    const { run, read, orgId, line, customerId, supplierId } = await setup();
    const order = { docDate: today, customerId, lines: [{ ...line, qty: 2 }] };

    await read('sales/pipeline', { ...order, docType: 'SQ' });
    await read('sales/pipeline', { ...order, docType: 'SO' });
    await read('purchases/orders', { orderDate: today, supplierId, lines: [{ productId: line.productId, qty: 3, unitCostMajor: '12.34' }] });

    const customerIds = [crypto.randomUUID(), customerId];
    const supplierIds = [crypto.randomUUID(), supplierId];

    expect((await run('sales_orders_pivot', { customerIds })).rows).toMatchObject([{ annual: 2000 }]);
    expect((await run('sales_orders_pivot', { customerIds: [crypto.randomUUID()] })).rows).toEqual([]);
    expect((await run('purchase_orders_products_pivot', { supplierIds })).rows).toMatchObject([{ annual: 37.02 }]);
    expect((await run('purchase_orders_products_pivot', { supplierIds: [crypto.randomUUID()] })).rows).toEqual([]);
    expect((await run('sales_orders_pivot')).rows).toMatchObject([{ annual: 2000, measureTwo: 2 }]);
    expect((await run('purchase_orders_products_pivot')).rows).toMatchObject([{ annual: 37.02, measureTwo: 3 }]);
    expect((await run('sales_orders_products_pivot', { productId: crypto.randomUUID() })).rows).toEqual([]);

    const bankAccountCode = NOMINAL_CODES.CURRENT_BANK;

    await read('banking/vouchers', {
      docType: 'ER', voucherDate: today, amountMajor: '201.03', bankAccountCode,
      offsetAccountCode: NOMINAL_CODES.SALES_INCOME, memo: 'Other receipt',
    });
    await read('banking/vouchers', {
      docType: 'EP', voucherDate: today, amountMajor: '12.03', bankAccountCode,
      offsetAccountCode: NOMINAL_CODES.TEA_REFRESHMENTS, memo: 'Tea and coffee',
    });

    const nominal = await withTenantTx(db, orgId, tx => tx.select().from(accounts));
    const expense = nominal.find(a => a.code === NOMINAL_CODES.TEA_REFRESHMENTS);
    const only = { nominalId: expense?.id, sectionId: expense?.sectionId };

    const bankAccountIds = [crypto.randomUUID(), nominal.find(a => a.code === bankAccountCode)?.id];

    expect((await run('bank_payments_pivot', { bankAccountIds })).rows).toMatchObject([{ annual: 12.03 }]);
    expect((await run('bank_receipts_pivot', { bankAccountIds: [crypto.randomUUID()] })).rows).toEqual([]);
    expect((await run('bank_pivot')).rows).toMatchObject([{ annual: 201.03, measureTwo: 12.03 }]);
    const bank = nominal.find(a => a.code === bankAccountCode);
    const selectedBank = { bankAccountIds, nominalIds: [bank?.id], sectionIds: [bank?.sectionId] };

    expect((await run('bank_pivot', selectedBank)).rows).toMatchObject([{ annual: 201.03, measureTwo: 12.03 }]);
    expect((await run('bank_pivot', { ...selectedBank, sectionIds: [crypto.randomUUID()] })).rows).toEqual([]);
    expect((await run('bank_pivot', { ...selectedBank, nominalIds: [expense?.id] })).rows).toEqual([]);
    expect((await run('bank_receipts_pivot')).rows).toMatchObject([{ annual: 201.03 }]);
    expect((await run('bank_payments_pivot', only)).rows).toMatchObject([{ annual: 12.03 }]);
    expect((await run('bank_payments_pivot', { bankAccountId: crypto.randomUUID() })).rows).toEqual([]);
    expect((await run('expenses_pivot', only)).rows).toMatchObject([{ annual: 12.03 }]);
    expect((await run('profit_pivot')).totals.netProfit).toBe(189);
    expect((await run('project_profit_pivot')).rows).toEqual([]);
  });
});
