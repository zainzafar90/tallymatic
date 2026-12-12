import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('group totals follow sorted rows, field filters and ungrouped exports', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const code = 'Market-' + crypto.randomUUID().slice(0, 8);
  const today = new Date().toISOString().slice(0, 10);

  async function post<T>(path: string, data: object): Promise<T> {
    const res = await request.post('/api/' + path, { data, headers: { 'Idempotency-Key': crypto.randomUUID() } });

    expect(res.status(), await res.text()).toBe(201);

    return await res.json() as T;
  }

  await enableModulesForE2e(request);

  const { product } = await post<{ product: { id: string } }>('masters/products', {
    code, name: code, productType: 'service', salePriceMajor: '10', purchaseCostMajor: '0',
  });
  const { customer } = await post<{ customer: { id: string } }>('masters/customers', {
    businessName: code, customFields: [code, 'Wholesale', '', ''],
  });

  for (const amount of ['14.27', '26.05']) {
    await post('sales/invoices', {
      customerId: customer.id, invoiceDate: today,
      lines: [{ productId: product.id, qty: 1, unitPriceMajor: amount, taxRatePct: 0 }],
    });
  }

  await page.goto('/reports?reportId=sales_register');

  const dialog = page.getByRole('dialog');
  const grouping = dialog.getByRole('button', { name: 'Group by' });
  const run = dialog.getByRole('button', { name: 'Run Report' });
  const rows = dialog.locator('tbody tr');

  await dialog.getByText('Report fields', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Field 1' }).press('Enter');
  await page.getByRole('option', { name: code, exact: true }).click();
  await page.keyboard.press('Escape');
  await grouping.click();
  await page.getByRole('option', { name: 'Party', exact: true }).click();
  await run.click();
  await expect(rows).toHaveCount(2);

  const amount = dialog.getByRole('button', { name: 'Total', exact: true });

  await amount.click();
  await amount.click();
  await expect(rows.first()).toContainText('26.05');
  await expect(rows.first()).toContainText('40.32');
  await expect(rows.last()).not.toContainText('40.32');
  await dialog.getByRole('button', { name: 'Group Total', exact: true }).click();
  await grouping.click();
  await page.getByRole('option', { name: 'No grouping', exact: true }).click();
  await run.click();
  await expect(rows).toHaveCount(2);

  const download = page.waitForEvent('download');

  await dialog.getByRole('button', { name: 'Export CSV' }).click();

  const csv = await readFile(await (await download).path(), 'utf8');

  expect(csv).not.toContain('Group Total');
  expect(csv.trim().split('\r\n')).toHaveLength(3);
  guard.assertClean();
});
