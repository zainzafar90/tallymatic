import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('sales summaries retain the selected Product across batch, category and Customer reports', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const code = 'LOT' + suffix;
  const name = 'Seller ' + suffix;
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());

  async function post<T>(path: string, data: object) {
    const response = await request.post('/api/' + path, { data, headers: { 'Idempotency-Key': crypto.randomUUID() } });

    expect(response.status(), await response.text()).toBe(201);

    return await response.json() as T;
  }

  await enableModulesForE2e(request);

  const category = 'Unused ' + suffix;

  await post('masters/categories', { name: category });

  const { product } = await post<{ product: { id: string } }>('masters/products', {
    code, name: 'Display ' + suffix, salePriceMajor: '10.03', purchaseCostMajor: '4',
  });
  const { customer } = await post<{ customer: { id: string } }>('masters/customers', { businessName: name });

  await post('inventory/adjustments', { productId: product.id, qty: 5, direction: 'in', unitCostMajor: '4', date });
  await post('sales/invoices', {
    customerId: customer.id, invoiceDate: date, lines: [{ productId: product.id, qty: 3, unitPriceMajor: '10.03' }],
  });
  await page.goto('/reports?reportId=sales_register');

  const dialog = page.getByRole('dialog');
  const preset = dialog.getByRole('combobox', { name: 'Report', exact: true });
  const run = dialog.getByRole('button', { name: 'Run Report' });
  const rows = dialog.locator('tbody tr');

  for (const [label, expected] of [
    ['Product Sale Summary (By Batch)', code], ['Category Sale Summary', 'Uncategorized'],
    ['Customer Products', name], ['Product Sale Summary', code],
  ] as const) {
    await preset.fill(label);
    await page.getByRole('option', { name: label, exact: true }).click();

    if (label === 'Product Sale Summary (By Batch)') {
      await dialog.getByRole('button', { name: 'Product', exact: true }).click();
      await page.getByRole('combobox', { name: 'Type to search...' }).fill(code);
      await page.getByRole('option', { name: new RegExp(code) }).click();
      await page.keyboard.press('Escape');
    }

    await run.click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(expected);
    await expect(rows.first().locator('td').last()).toHaveText('30.09');
  }

  const categoryFilter = dialog.getByRole('button', { name: 'Category', exact: true });

  await categoryFilter.click();
  await page.getByRole('combobox', { name: 'Type to search...' }).fill(category);
  await page.getByRole('option', { name: category, exact: true }).click();
  await page.keyboard.press('Escape');

  const response = page.waitForResponse(r => r.url().endsWith('/api/reports/run'));

  await run.click();
  expect((await (await response).json()).report.rows).toEqual([]);
  await expect(rows).toHaveCount(0);

  const header = 'Sale Invoices/Credits (By Date)';

  await preset.fill(header);
  await page.getByRole('option', { name: header, exact: true }).click();
  await expect(categoryFilter).toHaveCount(0);
  await run.click();
  await expect(rows.filter({ hasText: name })).toHaveCount(1);
  guard.assertClean();
});
