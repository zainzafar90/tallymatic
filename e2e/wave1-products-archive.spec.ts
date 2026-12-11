import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test.describe('Wave 1: Products Active/Archived/All filter & Unarchive workflow', () => {
  const suffix = `A${String(Date.now()).slice(-5)}`;
  const productName = `E2E Archive Item ${suffix}`;
  const productCode = `ARC-${suffix}`;

  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);

    const res = await request.post('/api/masters/products', {
      headers: { 'Idempotency-Key': `e2e-arc-${suffix}` },
      data: { code: productCode, name: productName, salePriceMajor: '1500', purchaseCostMajor: '900' },
    });

    expect(res.status(), await res.text()).toBe(201);
  });

  test('filters Active, Archived, All and unarchives a product cleanly', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inventory/products');
    await expect(page.getByRole('heading', { name: 'Products', exact: true })).toBeVisible();

    const search = page.getByPlaceholder(/Filter by name or code/i);

    await search.fill(productCode);

    const statusGroup = page.getByRole('group', { name: 'Filter by record status' });
    const row = page.locator('tbody tr').filter({ hasText: productName }).first();

    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(page.locator('tbody tr').filter({ hasText: productName })).toHaveCount(0);

    await statusGroup.getByRole('button', { name: 'Archived', exact: true }).click();
    await expect(row).toBeVisible();
    await expect(row.getByRole('button', { name: 'Unarchive', exact: true })).toBeVisible();

    await statusGroup.getByRole('button', { name: 'All', exact: true }).click();
    await expect(row).toBeVisible();

    await row.getByRole('button', { name: 'Unarchive', exact: true }).click();
    await statusGroup.getByRole('button', { name: 'Active', exact: true }).click();
    await expect(row).toBeVisible();
    await expect(row.getByRole('button', { name: 'Archive', exact: true })).toBeVisible();

    guard.assertClean();
  });
});
