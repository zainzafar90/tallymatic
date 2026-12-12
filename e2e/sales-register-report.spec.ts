import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('Sales Register matches Customer, transaction and invoice filters in the preview and CSV', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const nameA = 'C10 Alpha ' + suffix;
  const nameB = 'C10 Beta ' + suffix;
  const today = new Date().toISOString().slice(0, 10);

  async function post<T>(path: string, data: object): Promise<T> {
    const response = await request.post('/api/' + path, { data, headers: { 'Idempotency-Key': crypto.randomUUID() } });

    expect(response.status(), await response.text()).toBe(201);

    return await response.json() as T;
  }

  await enableModulesForE2e(request);
  const { product } = await post<{ product: { id: string } }>('masters/products', {
    code: 'C10-' + suffix, name: 'C10 Part ' + suffix, purchaseCostMajor: '10', salePriceMajor: '125.50',
  });

  await post('inventory/adjustments', {
    productId: product.id, date: today, direction: 'in', qty: 5, unitCostMajor: '10',
  });
  const sell = async (businessName: string) => {
    const { customer } = await post<{ customer: { id: string } }>('masters/customers', { businessName });

    return post<{ invoiceId: string; invoiceNumber: string }>('sales/invoices', {
      customerId: customer.id, invoiceDate: today,
      lines: [{ productId: product.id, qty: 2, taxRatePct: 10 }],
    });
  };
  const first = await sell(nameA);
  const second = await sell(nameB);
  const { credit } = await post<{ credit: { creditNumber: string } }>('sales/credits', {
    invoiceId: first.invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ productId: product.id, qty: 1 }],
  });

  await page.goto('/reports?reportId=sales_register');

  const dialog = page.getByRole('dialog');
  const run = dialog.getByRole('button', { name: 'Run Report' });
  const csv = dialog.getByRole('button', { name: 'Export CSV' });
  const customers = dialog.getByRole('button', { name: 'Customers', exact: true });
  const type = dialog.getByRole('button', { name: 'Transaction Type' });
  const lower = dialog.getByLabel('Invoice From');
  const upper = dialog.getByLabel('Invoice To');
  const rows = dialog.locator('tbody tr');

  await customers.press('Enter');
  const search = page.getByRole('combobox', { name: 'Search customer...' });

  await search.fill(suffix);
  await expect(page.getByRole('option', { name: new RegExp(nameA) })).toBeVisible();
  await search.press('Enter');
  await search.press('ArrowDown');
  await search.press('Enter');
  await search.press('Escape');
  await expect(customers).toHaveText('2 customers');
  await type.click();
  await page.getByRole('option', { name: 'Invoices', exact: true }).click();
  await page.keyboard.press('Escape');

  let runs = 0;

  page.on('request', req => {
    if (req.url().endsWith('/api/reports/run')) {
      runs++;
    }
  });

  await run.dblclick();
  await expect(rows).toHaveCount(2);
  expect(runs).toBe(1);
  await expect(dialog.getByText(first.invoiceNumber, { exact: true })).toBeVisible();
  await expect(dialog.getByText(second.invoiceNumber, { exact: true })).toBeVisible();
  await lower.fill(second.invoiceNumber);
  await expect(rows).toHaveCount(0);
  await upper.fill(first.invoiceNumber);
  await expect(dialog.getByRole('alert')).toContainText('lower invoice number');
  await expect(run).toBeDisabled();
  await expect(csv).toBeDisabled();
  await upper.fill(second.invoiceNumber);
  await run.click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(nameB);
  await type.click();
  await page.getByRole('option', { name: 'Invoices', exact: true }).click();
  await page.getByRole('option', { name: 'Credit Notes', exact: true }).click();
  await page.keyboard.press('Escape');
  await run.click();
  await expect(dialog.getByText('No Records in Selected Period')).toBeVisible();
  await lower.fill(credit.creditNumber.toLowerCase());
  await upper.fill(credit.creditNumber);
  await run.click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(nameA);
  await expect(dialog.getByText(/^Total:/).locator('bdi')).toHaveText('-138.05');

  const file = page.waitForEvent('download');

  await csv.click();
  const download = await file;
  const content = await readFile(await download.path(), 'utf8');

  expect(download.suggestedFilename()).toBe('sales_register.csv');
  expect(content.split('\r\n')).toEqual([
    'Date,Type,Invoice #,Customer,Subtotal,Tax,Total,Open Balance,Status',
    [today, 'SC', credit.creditNumber, nameA, '-125.5', '-12.55', '-138.05', '0', 'paid'].join(','),
  ]);
  guard.assertClean();
});
