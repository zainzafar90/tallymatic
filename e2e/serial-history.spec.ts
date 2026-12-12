import { expect, test } from '@playwright/test';
import { assertE2eTenantInvariants, attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('Stock history keeps serial filters across reload and traces one unit in Reports', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 7);
  const date = new Date().toISOString().slice(0, 10);

  await enableModulesForE2e(request);
  await page.goto('/inventory/products');
  await page.getByRole('button', { name: 'Add Product' }).first().click();
  const master = page.getByRole('dialog');

  await master.locator('#master-name').fill('Battery ' + suffix);
  await master.locator('#master-code').fill('SN-' + suffix);
  await master.locator('#prod-sale').fill('450');
  await master.locator('#prod-cost').fill('300');
  await master.getByLabel(/Require a serial number/).check();
  const created = page.waitForResponse(r => r.url().endsWith('/api/masters/products') && r.request().method() === 'POST');

  await master.getByRole('button', { name: 'Save', exact: true }).click();
  const product = await created;

  expect(product.status(), await product.text()).toBe(201);
  expect(await product.json()).toMatchObject({ product: { trackSerials: true } });
  const { product: { id: productId } } = await product.json() as { product: { id: string } };

  for (const serialNumber of ['A-' + suffix, 'B-' + suffix]) {
    const posted = await request.post('/api/inventory/adjustments', {
      data: { direction: 'in', qty: 1, date, productId, serialNumber }, headers: { 'Idempotency-Key': crypto.randomUUID() },
    });

    expect(posted.status(), await posted.text()).toBe(201);
  }

  await page.goto('/inventory/warehouses?stockHistory=1');
  await page.getByLabel('Serialized units only').check();
  const filter = page.getByPlaceholder('Search SKU, product, lot or serial');

  await filter.fill('a-' + suffix);
  await expect(page.getByText('1 lot · 1 on hand')).toBeVisible();
  await expect(page.getByText('A-' + suffix, { exact: true })).toBeVisible();
  await expect(page.getByText('B-' + suffix, { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Reverse order' }).click();
  await page.reload();
  await expect(filter).toHaveValue('a-' + suffix);
  await expect(page.getByLabel('Serialized units only')).toBeChecked();
  await expect(page.getByText('A-' + suffix, { exact: true })).toBeVisible();

  await page.goto('/reports?reportId=serial_trace');
  const dialog = page.getByRole('dialog');

  await dialog.getByLabel(/serial number/i).fill('A-' + suffix);
  await dialog.getByRole('button', { name: 'Run Report' }).click();
  await expect(dialog.locator('tbody tr')).toHaveCount(1);
  await expect(dialog.locator('tbody tr')).toContainText('A-' + suffix);
  await assertE2eTenantInvariants(request, 'stock-serials');
  guard.assertClean();
});
