import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test.describe('Wave 4A: Multi-level Category Tree & Subtree Product Filtering', () => {
  const sfx = `T4${String(Date.now()).slice(-5)}`;
  const rootName = `Displays ${sfx}`;
  const midName = `OLED ${sfx}`;
  const leafName = `iPhone 15 ${sfx}`;
  const flatName = `Cables ${sfx} : Type-C`;
  const prodCode = `DISP-${sfx}`;

  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);

    const r0 = await request.post('/api/masters/categories', { data: { name: rootName } });
    const rootId = ((await r0.json()) as { category: { id: string } }).category.id;
    const r1 = await request.post('/api/masters/categories', { data: { name: midName, parentId: rootId } });
    const midId = ((await r1.json()) as { category: { id: string } }).category.id;
    const r2 = await request.post('/api/masters/categories', { data: { name: leafName, parentId: midId } });
    const leafId = ((await r2.json()) as { category: { id: string } }).category.id;
    const rFlat = await request.post('/api/masters/categories', { data: { name: flatName } });

    expect(r0.status()).toBe(201);
    expect(r1.status()).toBe(201);
    expect(r2.status()).toBe(201);
    expect(rFlat.status()).toBe(201);

    const pRes = await request.post('/api/masters/products', {
      headers: { 'Idempotency-Key': `e2e-w4a-${sfx}` },
      data: { code: prodCode, name: `OLED Panel ${sfx}`, categoryId: leafId, salePriceMajor: '12500', purchaseCostMajor: '8000' },
    });

    expect(pRes.status(), await pRes.text()).toBe(201);
  });

  test('renders tree in Categories drawer, applies opt-in flat split, and filters Products by parent subtree', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inventory/products');
    await expect(page.getByRole('heading', { name: 'Products', exact: true })).toBeVisible();

    await page.getByRole('button', { name: /Categories/i }).first().click();

    const dialog = page.getByRole('dialog');

    await expect(dialog.locator('li', { hasText: rootName })).toBeVisible();
    await expect(dialog.locator('li', { hasText: leafName })).toBeVisible();

    const splitBtn = dialog.getByRole('button', { name: /Split flat names/i });

    await expect(splitBtn).toBeVisible();
    await splitBtn.click();
    await expect(dialog.getByText(`Cables ${sfx} › Type-C`)).toBeVisible();
    await dialog.getByRole('button', { name: /Apply Split/i }).click();
    await expect(dialog.getByRole('button', { name: /Apply Split/i })).toBeHidden();
    await expect(dialog.locator('li', { hasText: flatName })).toHaveCount(0);
    await expect(dialog.locator('li', { hasText: 'Type-C' }).first()).toBeVisible();

    const rootRow = dialog.locator('li', { hasText: rootName }).first();

    await rootRow.getByRole('button', { name: /1 product/i }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('tbody tr').filter({ hasText: prodCode })).toHaveCount(1);

    guard.assertClean();
  });
});
