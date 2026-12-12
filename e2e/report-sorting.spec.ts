import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('sales detail filters and sorts every page and preserves that order in the full CSV', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const code = 'RPT-' + suffix;
  const today = new Date().toISOString().slice(0, 10);

  async function post<T>(path: string, data: object) {
    const response = await request.post('/api/' + path, { data, headers: { 'Idempotency-Key': crypto.randomUUID() } });

    expect(response.status(), await response.text()).toBe(201);

    return await response.json() as T;
  }

  await enableModulesForE2e(request);

  const { product } = await post<{ product: { id: string } }>('masters/products', {
    code, name: 'Consultation ' + suffix, productType: 'service', salePriceMajor: '100', purchaseCostMajor: '0',
  });
  const { customer } = await post<{ customer: { id: string } }>('masters/customers', { businessName: 'Report ' + suffix });

  await post('sales/invoices', {
    customerId: customer.id, invoiceDate: today,
    lines: Array.from({ length: 101 }, (_, index) => ({ productId: product.id, qty: 1, unitPriceMajor: String(index + 1), taxRatePct: 0 })),
  });
  await page.goto('/reports?reportId=sales_register');

  const dialog = page.getByRole('dialog');
  const preset = dialog.getByRole('combobox', { name: 'Report', exact: true });
  const run = dialog.getByRole('button', { name: 'Run Report' });
  const rows = dialog.locator('tbody tr');

  await preset.fill('Sale Invoices/Credits Detail (By Date)');
  await page.getByRole('option', { name: 'Sale Invoices/Credits Detail (By Date)', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Product', exact: true }).fill(code);
  await page.getByRole('option', { name: new RegExp(code) }).click();
  await run.click();
  await expect(rows).toHaveCount(50);
  await expect(dialog.getByText(/^Total:/).locator('bdi')).toHaveText('5151');
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first().locator('td').last()).toHaveText('101');

  const total = dialog.getByRole('button', { name: 'Total', exact: true });

  await total.click();
  await total.click();
  await expect(rows).toHaveCount(50);
  await expect(rows.first().locator('td').last()).toHaveText('101');

  const file = page.waitForEvent('download');

  await dialog.getByRole('button', { name: 'Export CSV' }).click();
  const csv = await readFile(await (await file).path(), 'utf8');

  expect(csv.split('\r\n').slice(1).map(row => Number(row.split(',').at(-1)))).toEqual(Array.from({ length: 101 }, (_, i) => 101 - i));
  await preset.fill('Customer Products Sale Summary');
  await page.getByRole('option', { name: 'Customer Products Sale Summary', exact: true }).click();
  await expect(rows).toHaveCount(0);
  await run.click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(code);
  await expect(rows.first().locator('td').last()).toHaveText('5151');
  guard.assertClean();
});
