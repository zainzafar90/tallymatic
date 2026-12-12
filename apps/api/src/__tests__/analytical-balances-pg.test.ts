import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { salesInvoices, supplierBills, withTenantTx } from '@tezaccount/db';
import { analyticalPreset } from '@tezaccount/shared';
import { runAnalyticsAndAuditEngine } from '../modules/reports/engines-analytics-audit.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const payment = { paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, paymentDate: today };

async function setup() {
  const f = await shop();

  async function post<T>(path: string, data: object) {
    const response = await f.request(path, data);

    expect(response.ok, await response.clone().text()).toBe(true);

    return await response.json() as T;
  }

  async function rows(presetName: string, filters = {}) {
    const { report } = await post<{ report: ReportExecutionResult }>('reports/run', {
      engineId: 'analytical_crosstab', presetName, fromDate: today, toDate: today, ...filters,
    });

    return report.rows;
  }

  await post('platform/addons', { addonKey: 'addon_analytical', enabled: true });

  return { ...f, post, rows };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Analytical document quantities and balances', () => {
  it.each([1, 3])('counts each Purchase Order quantity once when billing %i service units with stock', async qty => {
    const { post, rows, supplierId, line } = await setup();
    const { product } = await post<{ product: { id: string } }>('masters/products', {
      code: 'LAB', name: 'Labour', productType: 'service', salePriceMajor: '150', purchaseCostMajor: '100',
    });
    const service = { productId: product.id, unitCostMajor: '100' };
    const stock = { productId: line.productId, unitCostMajor: '200' };
    const { purchaseOrder } = await post<{ purchaseOrder: { id: string } }>('purchases/orders', {
      supplierId, orderDate: today, lines: [{ ...service, qty: 1.5 }, { ...service, qty: 1.5 }, { ...stock, qty: 2 }],
    });
    const bill = { supplierId, sourcePoId: purchaseOrder.id, billDate: today };
    const rate = (productId: string) => rows('bills_products_pivot', { productId, measureOne: 'rate' });

    await post('purchases/bills', { ...bill, lines: [{ ...service, qty }, { ...stock, qty: 2 }] });
    expect(await rate(stock.productId)).toMatchObject([{ annual: 200, measureTwo: 2 }]);

    if (qty === 1) {
      expect(await rate(product.id)).toMatchObject([{ annual: 100, measureTwo: 1 }]);
      await post('purchases/bills', { ...bill, lines: [{ ...service, qty: 2 }] });
    }

    expect(await rate(product.id)).toMatchObject([{ annual: 100, measureTwo: 3 }]);
    expect(await rows('bills_supplier_products_pivot', { productId: product.id })).toMatchObject([{ annual: 300, measureTwo: 3 }]);
  });

  it('reduces open Khata credit on each offset without counting the original invoice twice', async () => {
    const { post, rows, customerId, line } = await setup();
    const invoice = () => post<{ invoiceId: string }>('sales/invoices', {
      customerId, invoiceDate: today, lines: [{ ...line, unitPriceMajor: '100' }],
    });
    const { invoiceId } = await invoice();

    await post('sales/tranches', { customerId, invoiceId, amountMajor: '100', ...payment });
    const { credit } = await post<{ credit: { id: string } }>('sales/credits', {
      invoiceId, creditDate: today, refundMode: 'credit_khata', restockType: 'good_stock', lines: [{ productId: line.productId, qty: 1 }],
    });
    const balance = (docType?: string) => rows('sales_pivot', { docType, measureOne: 'balance' });

    expect(await balance('SC')).toMatchObject([{ annual: -100 }]);
    expect(await balance()).toMatchObject([{ annual: -100 }]);
    const target = await invoice();
    const offset = (amountMajor: string) => post('sales/credits/' + credit.id + '/offset', {
      targetInvoiceId: target.invoiceId, offsetDate: today, amountMajor,
    });

    await offset('40.25');
    expect(await balance('SC')).toMatchObject([{ annual: -59.75 }]);
    expect(await balance('SI')).toMatchObject([{ annual: 59.75 }]);
    expect(await balance()).toMatchObject([{ annual: 0 }]);
    await offset('59.75');
    expect(await balance('SC')).toMatchObject([{ annual: 0 }]);
  });

  it.each([
    ['cash_refund', '100', 0],
    ['credit_khata', '40', -40],
  ] as const)('excludes amounts already applied or paid via %s', async (refundMode, amountMajor, annual) => {
    const { post, rows, customerId, line } = await setup();
    const { invoiceId } = await post<{ invoiceId: string }>('sales/invoices', {
      customerId, invoiceDate: today, lines: [{ ...line, unitPriceMajor: '100' }],
    });

    const { receiptId } = await post<{ receiptId: string }>('sales/tranches', { customerId, invoiceId, amountMajor, ...payment });
    await post('sales/credits', {
      invoiceId, creditDate: today, refundMode, restockType: 'good_stock', lines: [{ productId: line.productId, qty: 1 }],
    });
    expect(await rows('sales_pivot', { docType: 'SC', measureOne: 'balance' })).toMatchObject([{ annual }]);

    if (refundMode === 'credit_khata') {
      await post('sales/receipts/' + receiptId + '/refund', {
        refundDate: today, bankAccountCode: payment.bankAccountCode, amountMajor: '30.50', reason: 'Customer refund',
      });
      expect(await rows('sales_pivot', { docType: 'SC', measureOne: 'balance' })).toMatchObject([{ annual: -9.5 }]);
    }
  });

  it('uses each credit posting audit separately when legacy consumption is missing', async () => {
    const { post, rows, customerId, line, orgId } = await setup();
    const { invoiceId } = await post<{ invoiceId: string }>('sales/invoices', {
      customerId, invoiceDate: today, lines: [{ ...line, qty: 2, unitPriceMajor: '100' }],
    });
    const issue = () => post<{ credit: { id: string } }>('sales/credits', {
      invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ productId: line.productId, qty: 1 }],
    });

    await post('sales/tranches', { customerId, invoiceId, amountMajor: '100', ...payment });
    const { credit } = await issue();

    await issue();
    await withTenantTx(db, orgId, tx => tx.update(salesInvoices).set({ creditedMinor: 0n })
      .where(eq(salesInvoices.id, credit.id)));
    expect(await rows('sales_pivot', { docType: 'SC', measureOne: 'amount', measureTwo: 'balance' }))
      .toMatchObject([{ annual: -200 }, { annual: -100 }]);
  });

  it('keeps untraced Sales Credit balances unknown even when the invoice records another credit', async () => {
    const { post, customerId, line, orgId } = await setup();
    const { invoiceId } = await post<{ invoiceId: string }>('sales/invoices', {
      customerId, invoiceDate: today, lines: [{ ...line, qty: 2, unitPriceMajor: '100' }],
    });
    const issue = () => post<{ credit: { id: string } }>('sales/credits', {
      invoiceId, creditDate: today, refundMode: 'credit_khata', restockType: 'good_stock', lines: [{ productId: line.productId, qty: 1 }],
    });

    await post('sales/tranches', { customerId, invoiceId, amountMajor: '100', ...payment });
    await issue();

    const { credit } = await issue();
    const month = new Date(today).toLocaleString('en', { month: 'short', timeZone: 'UTC' }).toLowerCase();

    await withTenantTx(db, orgId, async tx => {
      const run = async (docTypes: ('SI' | 'SC')[]) => (await runAnalyticsAndAuditEngine(tx, {
        engineId: 'analytical_crosstab', presetName: 'sales_pivot', basis: 'accrual', dataset: 'sales', organizationId: orgId,
        docTypes, measureOne: 'amount', measureTwo: 'balance',
      }, analyticalPreset('sales_pivot'), true)).rows;
      const unknown = [{ annual: -200 }, { [month]: null, annual: null }];

      expect(await run(['SC'])).toMatchObject([{ annual: -200 }, { [month]: -100, annual: -100 }]);
      await tx.execute(sql`CREATE TEMP TABLE audit_logs ON COMMIT DROP AS
        SELECT * FROM public.audit_logs WHERE entity_id IS DISTINCT FROM ${credit.id}::uuid`);
      expect(await run(['SC'])).toMatchObject(unknown);
      expect(await run(['SI', 'SC'])).toMatchObject([{ annual: 0 }, { [month]: null, annual: null }]);
      expect(await run(['SI'])).toMatchObject([{ annual: 200 }, { [month]: 0, annual: 0 }]);
      await tx.execute(sql`CREATE TEMP TABLE sales_invoices ON COMMIT DROP AS SELECT * FROM public.sales_invoices`);
      await tx.execute(sql`UPDATE pg_temp.sales_invoices SET reference = NULL WHERE id = ${credit.id}`);
      expect(await run(['SC'])).toMatchObject(unknown);
      await tx.execute(sql`UPDATE pg_temp.sales_invoices SET credited_minor = 1 WHERE id = ${credit.id}`);
      expect(await run(['SC'])).toMatchObject([{ annual: -200 }, { [month]: -99.99, annual: -99.99 }]);
    });
  });

  it('uses the unapplied balance recorded on Supplier Credits', async () => {
    const { post, rows, supplierId, line, orgId } = await setup();
    const [bill] = await withTenantTx(db, orgId, tx => tx.select().from(supplierBills));

    await post('purchases/payments', {
      supplierId, billId: bill?.id, amountMajor: '2300', paymentDate: today,
      paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
    });
    await post('purchases/credits', {
      supplierId, billId: bill?.id, creditDate: today, productId: line.productId, qty: 1, reason: 'Return unit',
    });
    expect(await rows('bills_pivot', { docType: 'VC', measureOne: 'balance' })).toMatchObject([{ annual: -100 }]);
  });
});
