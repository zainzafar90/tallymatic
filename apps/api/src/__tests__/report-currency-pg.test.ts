import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, categories, organizations, products, salesInvoiceLines, salesInvoices, supplierBills, withTenantTx } from '@tezaccount/db';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { goodsReceiptFixture } from './goods-receipt.fixture.js';

async function setup(baseCurrency: string, unitPriceMinor: string, rates = { discountPct: 0, taxRatePct: 0 }) {
  const f = await goodsReceiptFixture(1, '100');
  const { organizationId, productId, supplierId, date, db } = f;
  const categoryId = await withTenantTx(db, organizationId, async tx => {
    const [category] = await tx.insert(categories).values({ organizationId, name: 'Parts' }).returning();

    if (!category) {
      throw new Error('Missing product category');
    }

    await tx.update(organizations).set({ baseCurrency }).where(eq(organizations.id, organizationId));
    await tx.update(accounts).set({ currencyCode: baseCurrency }).where(eq(accounts.organizationId, organizationId));
    await tx.update(products).set({ categoryId: category.id }).where(eq(products.id, productId));

    return category.id;
  });
  const post = async <T>(path: string, values: object) => {
    const response = await f.app.request('/api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify(values),
    });

    expect(response.ok, path + ' ' + await response.clone().text()).toBe(true);

    return await response.json() as T;
  };
  const run = async (engineId: string, presetName: string, filters = {}) => {
    const { report } = await post<{ report: ReportExecutionResult }>('reports/run', {
      engineId, presetName, fromDate: date, toDate: date, ...filters,
    });

    return report;
  };

  await post('platform/addons', { addonKey: 'addon_analytical', enabled: true });
  await post('purchases/bills', { supplierId, billDate: date, lines: [{ productId, qty: 3, unitCostMinor: '100' }] });

  const { customer } = await post<{ customer: { id: string } }>('masters/customers', {
    accountNumber: 'CUS', businessName: 'Counter', termDays: 30,
  });
  const { invoiceId } = await post<{ invoiceId: string }>('sales/invoices', {
    customerId: customer.id, invoiceDate: date, lines: [{ productId, qty: 1.5, unitPriceMinor, ...rates }],
  });

  return { ...f, run, post, categoryId, invoiceId, customerId: customer.id };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Document and analytical currency precision', () => {
  it.each([
    { currency: 'JPY', unit: '208', total: '312', sale: 312, rate: 208, bill: 300, profit: 162, paid: 12, remaining: 300, credit: 104 },
    { currency: 'KWD', unit: '1234', total: '1851', sale: 1.851, rate: 1.234, bill: 0.3, profit: 1.701, paid: 0.012, remaining: 1.839, credit: 0.617 },
  ])('renders $currency minor units in registers, summaries, groups, links and monthly pivots', async expected => {
    const f = await setup(expected.currency, expected.unit);
    const { date, run, categoryId, invoiceId, customerId, db, organizationId } = f;
    const { sale, rate, bill } = expected;

    await withTenantTx(db, organizationId, async tx => {
      const [invoice] = await tx.select().from(salesInvoices).where(eq(salesInvoices.id, invoiceId));
      const [line] = await tx.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.invoiceId, invoiceId));
      const [purchase] = await tx.select().from(supplierBills);

      expect(invoice?.totalMinor.toString()).toBe(expected.total);
      expect(line?.unitPriceMinor.toString()).toBe(expected.unit);
      expect(line?.lineTotalMinor.toString()).toBe(expected.total);
      expect(purchase?.totalMinor).toBe(300n);
    });

    const sales = (name: string, filters = {}) => run('sales_register', name, filters);
    const bills = (name: string, filters = {}) => run('purchase_payables', name, filters);
    const pivot = (name: string, filters = {}) => run('analytical_crosstab', name, filters);

    expect((await sales('sales_by_date', { groupBy: 'party' })).rows).toMatchObject([{ total: sale, balance: sale, groupTotal: sale }]);
    expect((await sales('sales_detail', { groupBy: 'product' })).rows).toMatchObject([{ qty: 1.5, total: sale, groupTotal: sale }]);
    expect((await sales('sales_invoice_lines')).rows).toMatchObject([{ qty: 1.5, qtyUom: 1.5, unitPrice: rate, total: sale }]);
    expect((await sales('sales_categories')).rows).toMatchObject([{ category: 'Parts', qty: 1.5, total: sale }]);
    expect((await sales('sales_unpaid', { groupBy: 'party' })).rows).toMatchObject([{ total: sale, groupTotal: sale }]);

    for (const name of ['sales_daily', 'sales_by_customer', 'sales_customer_products', 'sales_products', 'sales_batches', 'sales_party_lines']) {
      const report = await sales(name);

      expect(report.rows[0]?.total, name).toBe(sale);
      expect(report.totals.total, name).toBe(sale);
    }

    for (const name of ['bills_by_date', 'bills_by_supplier', 'bills_daily', 'bills_summary', 'bills_detail', 'bills_payment_date']) {
      const report = await bills(name);

      expect(report.rows[0]?.total, name).toBe(bill);
      expect(report.totals.total, name).toBe(bill);
    }

    expect((await bills('bills_products_summary')).rows).toMatchObject([{ qty: 3, amount: bill }]);
    expect((await bills('bills_unpaid', { groupBy: 'party' })).rows).toMatchObject([{ balance: bill, groupTotal: bill }]);
    expect((await pivot('sales_pivot')).rows).toMatchObject([{ jan: sale, annual: sale }]);
    expect((await pivot('sales_products_pivot', { categoryId, measureOne: 'rate', measureTwo: 'quantity' })).rows)
      .toMatchObject([{ jan: rate, annual: rate }, { jan: 1.5, annual: 1.5 }]);
    expect((await pivot('bills_products_pivot', { categoryId, measureOne: 'amount', measureTwo: 'quantity' })).rows)
      .toMatchObject([{ annual: bill }, { annual: 3 }]);
    expect((await pivot('profit_pivot')).totals.netProfit).toBe(expected.profit);

    await f.post('sales/tranches', {
      customerId, invoiceId, paymentDate: date, amountMinor: '12', paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
    });

    expect((await sales('sales_recovery_date')).rows).toMatchObject([{ total: sale, allocated: expected.paid, balance: expected.remaining }]);
    expect((await run('receivables_aging', 'aged_debtors_detail', { groupBy: 'party' })).rows)
      .toMatchObject([{ balance: expected.remaining, groupTotal: expected.remaining }]);
    expect((await bills('aged_creditors')).totals.grandTotal).toBe(bill);
    expect((await run('receivables_aging', 'receipts_register', { groupBy: 'party' })).rows)
      .toMatchObject([{ total: expected.paid, groupTotal: expected.paid }]);
    expect((await sales('sales_partial', { groupBy: 'party' })).rows).toMatchObject([{ balance: expected.remaining, groupTotal: expected.remaining }]);

    await f.post('sales/credits', {
      invoiceId, creditDate: date, restockType: 'good_stock', lines: [{ productId: f.productId, qty: 0.5 }],
    });

    const credits = await sales('sales_by_date', { docType: 'SC', groupBy: 'party' });

    expect(credits.rows).toMatchObject([{ groupTotal: -expected.credit, total: -expected.credit }]);
    expect(credits.totals.total).toBe(-expected.credit);
    expect((await sales('sales_categories')).rows).toMatchObject([{ qty: 1, returnedQty: 0.5, total: rate }]);
    expect((await pivot('sales_products_pivot', { measureOne: 'quantity', measureTwo: 'amount' })).rows)
      .toMatchObject([{ annual: 1 }, { annual: rate }]);
  });

  it.each([
    { currency: 'JPY', discount: 150, tax: 135, total: 1485 },
    { currency: 'KWD', discount: 0.15, tax: 0.135, total: 1.485 },
  ])('uses $currency precision for tax, discount and CSV totals', async ({ currency, discount, tax, total }) => {
    const { app, run } = await setup(currency, '1000', { discountPct: 10, taxRatePct: 10 });
    const category = await run('sales_register', 'sales_categories');
    const pivot = await run('analytical_crosstab', 'sales_products_pivot', { measureOne: 'discount', measureTwo: 'tax' });

    expect(category.rows).toMatchObject([{ category: 'Parts', discount, tax, total }]);
    expect(pivot.rows).toMatchObject([{ annual: discount }, { annual: tax }]);

    const csv = await app.request('/api/reports/export', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engineId: 'sales_register', presetName: 'sales_categories', format: 'csv' }),
    });

    expect(csv.status).toBe(200);
    expect((await csv.text()).trim().split('\r\n')[1]?.split(',').slice(-3)).toEqual([discount, tax, total].map(String));
  });

  it.each([
    { baseCurrency: 'JPY', exchangeRate: '100', base: 123 },
    { baseCurrency: 'KWD', exchangeRate: '0.5', base: 0.615 },
  ])('keeps foreign bill and order currencies independent from $baseCurrency', async ({ baseCurrency, exchangeRate, base }) => {
    const { run, post, supplierId, productId, date } = await setup(baseCurrency, '208');
    const document = { supplierId, currencyCode: 'USD', exchangeRate, lines: [{ productId, qty: 1, unitCostMinor: '123' }] };

    await post('purchases/bills', { ...document, billDate: date });
    await post('purchases/orders', { ...document, orderDate: date });

    const fx = await run('purchase_payables', 'fx_bills_detail');
    const purchaseOrders = await run('analytical_crosstab', 'purchase_orders_pivot');

    expect(fx.rows).toMatchObject([{ currency: 'USD', foreignTotal: 1.23, total: base, balance: base }]);
    expect(fx.totals.total).toBe(base);
    expect(purchaseOrders.rows.find(row => row.currency === 'USD')).toMatchObject({ annual: 1.23, measureTwo: 1 });
  });
});
