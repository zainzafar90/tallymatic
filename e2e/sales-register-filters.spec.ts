import { expect, test } from '@playwright/test';
import { assertE2eTenantInvariants, attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('Sales Invoices, Returns and Customer Receipts retain their own filters and sort through reload and Back', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const name = 'Filtered Customer ' + suffix;
  const today = new Date().toISOString().slice(0, 10);

  async function post<T>(path: string, data: object): Promise<T> {
    const response = await request.post('/api/' + path, { data, headers: { 'Idempotency-Key': crypto.randomUUID() } });

    expect(response.status(), await response.text()).toBe(201);

    return await response.json() as T;
  }

  await enableModulesForE2e(request);

  const { customer } = await post<{ customer: { id: string } }>('masters/customers', { businessName: name });
  const { product } = await post<{ product: { id: string } }>('masters/products', {
    code: 'RS-' + suffix, name: 'Register Part ' + suffix, salePriceMajor: '125.50', purchaseCostMajor: '20',
  });

  await post('inventory/adjustments', {
    productId: product.id, date: today, direction: 'in', qty: 5, unitCostMajor: '20',
  });

  const sell = (qty: number, amountMajor: string) => post<{ invoiceId: string; invoiceNumber: string }>('sales/invoices', {
    customerId: customer.id, invoiceDate: today, reference: 'PO-' + suffix, priceListId: null,
    lines: [{ productId: product.id, qty }],
    inlineReceipt: { paymentMode: 'cash', amountMajor, reference: 'REC-' + qty + '-' + suffix },
  });
  const first = await sell(1, '1.25');
  const second = await sell(2, '1.24');
  const { credit } = await post<{ credit: { creditNumber: string } }>('sales/credits', {
    invoiceId: second.invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ productId: product.id, qty: 1 }],
  });
  const rows = page.locator('tbody tr');
  const customers = page.getByRole('button', { name: 'All customers...' });
  const more = page.getByRole('button', { name: 'More filters' });
  const apply = page.getByRole('button', { name: 'Apply filters' });
  const select = async (label: string, option: string) => {
    await page.getByLabel(label, { exact: true }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };

  await page.goto('/sales/invoices?dateFrom=' + today + '&dateTo=' + today + '&page=1');
  await expect(more).toBeVisible();
  await expect(page).toHaveURL(/page=1/);
  await customers.click();
  await page.getByLabel('Search customer...').fill(suffix);
  await page.getByRole('checkbox', { name: new RegExp(suffix) }).click();
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/page=1/);
  await select('Status', 'Partial');
  await expect(rows).toHaveCount(2);
  await more.click();
  await page.getByLabel('Doc No.').fill('PO-' + suffix);
  await page.getByLabel('Number from').fill(first.invoiceNumber.toLowerCase());
  await page.getByLabel('Number to').fill(second.invoiceNumber);
  await page.getByLabel('Minimum amount').fill('125.50');
  await page.getByLabel('Maximum amount').fill('125.49');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('Check the order');
  await page.getByLabel('Maximum amount').fill('125.50');
  await page.getByLabel('Minimum balance').fill('124.25');
  await page.getByLabel('Maximum balance').fill('124.25');
  await apply.click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(first.invoiceNumber);
  await page.getByRole('columnheader', { name: 'Customer' }).getByRole('button').click();
  await expect(page).toHaveURL(/sortBy=customer/);
  await expect(page).toHaveURL(/sortDir=asc/);

  const invoiceUrl = page.url();

  await page.reload();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(first.invoiceNumber);
  await expect(customers).toContainText(name);
  await expect(page.getByRole('columnheader', { name: 'Customer' })).toHaveAttribute('aria-sort', 'ascending');
  await page.goto('/sales/returns?docType=SI&q=' + suffix);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(credit.creditNumber);
  await select('Sort by', 'Number');
  await page.reload();
  await expect(rows).toContainText(credit.creditNumber);
  await page.goBack();
  await expect(page).toHaveURL(invoiceUrl);
  await expect(rows).toContainText(first.invoiceNumber);
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page).not.toHaveURL(/minBalance|customerIds|dateFrom|documentStatus/);

  await page.goto('/sales/receipts?customerIds=' + customer.id);
  await expect(rows).toHaveCount(2);
  await select('Payment mode', 'Cash');
  await select('Status', 'Posted');
  await page.getByLabel('Account', { exact: true }).click();
  await page.getByRole('option', { name: /Cash/i }).first().click();
  await more.click();
  await page.getByLabel('Maximum unallocated').fill('0');
  await page.getByLabel('Minimum amount').fill('1.25');
  await apply.click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('REC-1-' + suffix);
  await select('Sort by', 'Tax Withheld');
  await page.getByRole('button', { name: 'Sort ascending' }).click();
  await page.getByRole('button', { name: 'Record Receipt' }).first().click();
  await expect(page).toHaveURL(/sales\/receipts\/new/);
  await page.goBack();
  await page.reload();
  await expect(page).toHaveURL(/bankAccountId=/);
  await expect(page).toHaveURL(/maxBalance=0/);
  await expect(page.getByRole('columnheader', { name: 'Tax Withheld' })).toHaveAttribute('aria-sort', 'ascending');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('REC-1-' + suffix);
  await expect(customers).toContainText(name);
  guard.assertClean();
  await assertE2eTenantInvariants(request, 'sales-register-filters');
});
