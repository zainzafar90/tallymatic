import { expect, test, type Page } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test.use({ hasTouch: true });

async function openPhonePos(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/pos');
  const search = page.locator('[data-pos-search="true"]');

  await expect(search).toBeVisible();

  return search;
}

async function stockedNames(page: Page): Promise<string[]> {
  const res = await page.request.get('/api/masters/search?type=products&q=&inStock=1&limit=40');
  const body = (await res.json()) as { items: Array<{ name: string }> };

  return body.items.map((item) => item.name);
}

test.describe('POS on a phone: edge cases', () => {
  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);
  });

  test('the keyboard Search key never adds an item the cashier did not choose', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const search = await openPhonePos(page);
    const names = await stockedNames(page);

    expect(names.filter((name) => /iphone/i.test(name)).length).toBeGreaterThan(1);
    await search.tap();
    await search.fill('iphone');
    await expect(page.locator('[data-pos-handheld-item]').nth(1)).toBeVisible();
    await search.press('Enter');

    await expect(search).not.toBeFocused();
    await expect(search).toHaveValue('iphone');
    await expect(page.locator('[data-pos-handheld-item]').nth(1)).toBeVisible();
    await page.getByRole('button', { name: 'Clear search' }).tap();
    await expect(page.locator('[data-pos-empty-cart="true"]')).toBeVisible();
    guard.assertClean();
  });

  test('offline, search still finds items loaded earlier and builds a sale', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const warmed = page.waitForResponse((r) => r.url().includes('/api/masters/search') && r.url().includes('q=&'));
    const search = await openPhonePos(page);
    const [firstName] = await stockedNames(page);

    await warmed;
    await page.context().setOffline(true);
    await search.fill(firstName ?? '');
    await page.locator('[data-pos-handheld-item]').first().tap();
    await expect(page.locator('[data-pos-line-control="remove"]')).toHaveCount(1);
    await page.context().setOffline(false);
    guard.assertClean();
  });

  test('a new sale clears a search left open, so the cart and Complete Sale come back', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const search = await openPhonePos(page);
    const [firstName] = await stockedNames(page);

    await search.fill(firstName ?? '');
    await page.locator('[data-pos-handheld-item]').first().tap();
    await expect(page.locator('[data-pos-checkout-btn="true"]')).toBeEnabled();
    await search.fill('iphone');
    await expect(page.locator('[data-pos-handheld-item]').first()).toBeVisible();
    await page.keyboard.press('Control+Enter');
    await expect(page.locator('[data-pos-receipt-dialog="true"]')).toBeVisible();
    await page.locator('[data-pos-new-sale="true"]').tap();

    await expect(search).toHaveValue('');
    await expect(page.locator('[data-pos-checkout-btn="true"]')).toBeInViewport({ ratio: 1 });
    guard.assertClean();
  });
});

test.describe('POS on a touch tablet with a keyboard', () => {
  test.use({ isMobile: true, viewport: { width: 1280, height: 800 } });

  test('Enter on the receipt starts the next sale', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.goto('/pos');
    expect(await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches)).toBe(true);
    await page.locator('[data-pos-product-id]').first().tap();
    await expect(page.locator('[data-pos-checkout-btn="true"]')).toBeEnabled();
    await page.keyboard.press('F9');
    await expect(page.locator('[data-pos-new-sale="true"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-pos-receipt-dialog="true"]')).toBeHidden();
    guard.assertClean();
  });
});
