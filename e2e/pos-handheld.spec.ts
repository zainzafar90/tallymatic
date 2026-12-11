import { expect, test, type Page } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

const PHONE = { width: 390, height: 844 };
const PHONES = [PHONE, { width: 360, height: 640 }];

test.use({ hasTouch: true });

async function openPhonePos(page: Page, viewport = PHONE) {
  await page.setViewportSize(viewport);
  await page.goto('/pos');
  const search = page.locator('[data-pos-search="true"]');

  await expect(search).toBeVisible();

  return search;
}

interface StockedProduct {
  code: string;
  name: string;
}

async function stockedProducts(page: Page): Promise<[StockedProduct, StockedProduct]> {
  const res = await page.request.get('/api/masters/search?type=products&q=&inStock=1&limit=2');
  const body = (await res.json()) as { items: StockedProduct[] };
  const [first, second] = body.items;

  expect(first && second).toBeTruthy();

  return [first ?? { code: '', name: '' }, second ?? { code: '', name: '' }];
}

test.describe('POS on a phone', () => {
  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);
  });

  for (const viewport of PHONES) {
    test(`shows search and cart only, never the product grid, at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      const guard = attachBrowserErrorGuards(page);
      const search = await openPhonePos(page, viewport);
      const cta = page.locator('[data-pos-checkout-btn="true"]');

      await expect(page.locator('[data-pos-cart-layout="handheld"]')).toBeVisible();
      await expect(page.locator('[data-pos-product-id]')).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Filter by product category/i })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Keyboard Shortcuts' })).toHaveCount(0);
      await expect(search).not.toBeFocused();
      await expect(cta).toBeInViewport({ ratio: 1 });
      await expect(cta).toBeDisabled();

      const ctaBox = await cta.boundingBox();
      const navBox = await page.getByRole('navigation', { name: /mobile/i }).boundingBox();

      expect((ctaBox?.y ?? 0) + (ctaBox?.height ?? 0)).toBeLessThanOrEqual(navBox?.y ?? 0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

      const [{ code }] = await stockedProducts(page);

      await search.fill(code);
      await search.press('Enter');
      await expect(cta).toBeEnabled();
      const label = cta.locator('span.truncate');

      expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      guard.assertClean();
    });
  }

  test('sells by searching items, scanning, picking a customer, and starting a new sale', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const search = await openPhonePos(page);
    const [first, second] = await stockedProducts(page);
    const { code } = first;
    const lines = page.locator('[data-pos-line-control="remove"]');
    const firstResult = page.locator('[data-pos-handheld-item]').first();

    await search.tap();
    await search.fill(first.name);
    await expect(firstResult).toContainText(first.name);
    await expect(page.locator('[data-pos-cart-layout="handheld"]')).toBeHidden();
    await firstResult.tap();
    await expect(search).toHaveValue('');
    await expect(lines).toHaveCount(1);

    await search.fill(second.name);
    await firstResult.tap();
    await expect(lines).toHaveCount(2);
    await expect(page.locator('[data-pos-cart-body="true"]')).toContainText(second.name);
    await page.locator('[data-pos-line-control="remove"]').nth(1).tap();
    await expect(lines).toHaveCount(1);

    await search.fill(`2*${code}`);
    await search.press('Enter');
    await expect(search).toHaveValue('');
    await expect(page.locator('[data-pos-cart-body="true"]').getByText(/^3$/)).toBeVisible();

    await search.fill('zzzz-no-such-item');
    await expect(page.locator('[data-pos-handheld-empty="true"]')).toContainText('No matches');
    await page.getByRole('button', { name: 'Clear search' }).tap();
    await expect(lines).toHaveCount(1);

    const customer = page.locator('#pos-customer-input');

    await customer.tap();
    await customer.fill('Bism');
    await page.getByRole('option', { name: /Bismillah/ }).first().tap();
    await expect(customer).toHaveValue(/Bismillah/);

    const cta = page.locator('[data-pos-checkout-btn="true"]');

    await expect(cta).toBeInViewport({ ratio: 1 });
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/pos/checkout') && r.request().method() === 'POST'),
      cta.tap(),
    ]);

    expect(res.status()).toBe(201);
    const newSale = page.locator('[data-pos-new-sale="true"]');

    await expect(newSale).toBeInViewport({ ratio: 1 });
    await newSale.tap();
    await expect(page.locator('[data-pos-empty-cart="true"]')).toBeVisible();
    await expect(customer).toHaveValue('');
    await expect(search).not.toBeFocused();
    guard.assertClean();
  });

  test('switches layout when the screen changes size and keeps the cart', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const search = await openPhonePos(page);
    const [{ code }] = await stockedProducts(page);

    await search.fill(code);
    await search.press('Enter');
    await expect(page.locator('[data-pos-line-control="remove"]')).toHaveCount(1);

    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(page.locator('[data-pos-product-id]').first()).toBeVisible();
    await expect(page.locator('[data-pos-cart-layout="workstation"]')).toBeVisible();
    await expect(page.locator('[data-pos-line-control="remove"]')).toHaveCount(1);

    await page.setViewportSize({ width: 768, height: 1024 });
    await expect(page.locator('[data-pos-cart-layout="handheld"]')).toBeVisible();
    await expect(page.locator('[data-pos-product-id]')).toHaveCount(0);
    guard.assertClean();
  });
});
