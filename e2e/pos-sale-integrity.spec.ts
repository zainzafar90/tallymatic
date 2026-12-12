import { expect, test, type Page } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

async function openDesktopPos(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/pos');
  const tiles = page.locator('[data-pos-product-id]');

  await expect(tiles.nth(1)).toBeVisible();

  return { tiles, search: page.locator('[data-pos-search="true"]') };
}

function countCheckouts(page: Page): { readonly count: number } {
  const counter = { count: 0 };

  page.on('request', (req) => {
    if (req.url().includes('/api/pos/checkout') && req.method() === 'POST') {
      counter.count += 1;
    }
  });

  return counter;
}

test.describe('POS sale integrity', () => {
  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);
    const res = await request.post('/api/masters/categories', { data: { name: 'Chargers' } });

    expect([201, 409]).toContain(res.status());
  });

  test('Shift+Enter in the discount box queues an offline sale once', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const { tiles } = await openDesktopPos(page);

    await tiles.first().click();
    await page.context().setOffline(true);
    await page.getByLabel('Counter Discount').focus();
    await page.keyboard.press('Shift+Enter');

    await expect(page.getByRole('button', { name: /Sync Queue \(1\)/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Sync Queue \(2\)/ })).toHaveCount(0);
    await page.context().setOffline(false);
    await expect(page.getByRole('button', { name: /Sync Queue/ })).toHaveCount(0);
    guard.assertClean();
  });

  test('keys inside the category search never complete the sale', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const checkouts = countCheckouts(page);
    const { tiles } = await openDesktopPos(page);

    await tiles.first().click();
    await page.getByRole('button', { name: /Filter by product category/i }).click();
    await expect(page.getByPlaceholder('Search categories...')).toBeFocused();

    for (const combo of ['Shift+Enter', 'Control+Enter', 'F9']) {
      await page.keyboard.press(combo);
    }

    await page.waitForTimeout(500);
    expect(checkouts.count).toBe(0);
    await expect(page.locator('[data-pos-receipt-dialog="true"]')).toHaveCount(0);
    guard.assertClean();
  });

  test('F9 right after closing the category list completes the sale', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const { tiles } = await openDesktopPos(page);

    await tiles.first().click();
    await expect(page.locator('[data-pos-checkout-btn="true"]')).toBeEnabled();
    await page.getByRole('button', { name: /Filter by product category/i }).click();
    await expect(page.getByPlaceholder('Search categories...')).toBeFocused();
    await page.keyboard.press('Escape');
    await page.keyboard.press('F9');

    await expect(page.locator('[data-pos-new-sale="true"]')).toBeFocused();
    guard.assertClean();
  });

  test('a scan that resolves after the sale never lands in the next sale', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const { tiles, search } = await openDesktopPos(page);
    const tileCode = (await tiles.nth(1).locator('p .font-mono-num').first().innerText()).trim();
    const lateCode = tileCode.slice(0, -1);

    const isLateLookup = (url: URL) => url.pathname === '/api/masters/search' && url.searchParams.get('q') === lateCode;

    await page.route(isLateLookup, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2500));
      await route.continue();
    });
    await tiles.first().click();
    await expect(page.locator('[data-pos-checkout-btn="true"]')).toBeEnabled();
    await search.pressSequentially(lateCode, { delay: 0 });
    await page.keyboard.press('Enter');
    await page.keyboard.press('F9');
    await expect(page.locator('[data-pos-receipt-dialog="true"]')).toBeVisible();
    await page.locator('[data-pos-new-sale="true"]').click();

    await page.waitForTimeout(3500);
    await expect(page.locator('[data-pos-empty-cart="true"]')).toBeVisible();
    guard.assertClean();
  });

  test('a completed sale clears the customer and payment method before New Sale', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const { tiles } = await openDesktopPos(page);
    const customer = page.locator('#pos-customer-input');

    await tiles.first().click();
    await customer.click();
    await customer.fill('Bism');
    await page.getByRole('option', { name: /Bismillah/ }).first().click();
    await page.getByRole('button', { name: 'Payment Method' }).click();
    await page.getByRole('option', { name: 'Card / POS' }).click();
    await expect(page.locator('[data-pos-checkout-btn="true"]')).toBeEnabled();
    await page.keyboard.press('F9');
    await expect(page.locator('[data-pos-receipt-dialog="true"]')).toBeVisible();

    await page.reload();
    await expect(page.locator('[data-pos-product-id]').first()).toBeVisible();
    await expect(customer).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Payment Method' })).toContainText('Cash Till');
    guard.assertClean();
  });

  test('a sale synced after going offline keeps its receipt for reprint', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const { tiles } = await openDesktopPos(page);
    const reprint = page.locator('[data-pos-reprint="true"]');
    const dialog = page.locator('[data-pos-receipt-dialog="true"]');

    await tiles.first().click();
    await page.context().setOffline(true);
    await page.keyboard.press('F9');
    await expect(page.getByRole('button', { name: /Sync Queue \(1\)/ })).toBeVisible();
    await expect(reprint).toHaveCount(0);

    await page.context().setOffline(false);
    await expect(reprint).toBeVisible();
    await expect(dialog).toHaveCount(0);

    await tiles.nth(1).click();
    await reprint.click();
    await expect(dialog).toContainText('Last receipt');
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(page.locator('[data-pos-line-control="remove"]')).toHaveCount(1);
    guard.assertClean();
  });
});
