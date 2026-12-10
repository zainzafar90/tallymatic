import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

const DESKTOP_VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

async function pageSlack(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
}

async function ensurePosCatalogDepth(request: APIRequestContext, targetCount: number): Promise<void> {
  const existing = await request.get('/api/masters/search?type=products&q=&inStock=1&limit=40');

  expect(existing.ok()).toBe(true);
  const body = (await existing.json()) as { items?: Array<{ id: string }> };
  const current = body.items?.length ?? 0;

  if (current >= targetCount) {
    return;
  }

  const today = new Date().toISOString().slice(0, 10);

  for (let i = current + 1; i <= targetCount; i += 1) {
    const code = `POS-LAY-${String(i).padStart(2, '0')}`;
    const createRes = await request.post('/api/masters/products', {
      data: {
        code,
        name: `POS Counter Accessory ${String(i).padStart(2, '0')} Long Model Name`,
        productType: 'stock',
        salePriceMajor: String(1000 + i * 50),
        purchaseCostMajor: '600',
        lowStockThreshold: 1,
      },
    });

    expect(createRes.status()).toBe(201);
    const created = (await createRes.json()) as { id?: string; product?: { id?: string } };
    const productId = created.id ?? created.product?.id ?? '';

    expect(productId).toBeTruthy();
    const adjRes = await request.post('/api/inventory/adjustments', {
      data: {
        direction: 'in',
        date: today,
        productId,
        qty: 12,
        unitCostMajor: '600',
        reference: `E2E-POS-SEED-${i}`,
      },
    });

    expect(adjRes.status()).toBe(201);
  }
}

test.describe('POS workstation layout', () => {
  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);
    await ensurePosCatalogDepth(request, 24);
  });

  for (const vp of DESKTOP_VIEWPORTS) {
    test(`split pane locks viewport at ${vp.width}x${vp.height}`, async ({ page }) => {
      const guard = attachBrowserErrorGuards(page);

      await page.setViewportSize(vp);
      await page.goto('/pos');

      const tiles = page.locator('[data-pos-product-id]');
      const cta = page.locator('[data-pos-checkout-btn="true"]');
      const catalog = page.locator('[data-pos-catalog-scroll="true"]');
      const body = page.locator('[data-pos-cart-body="true"]');
      const search = page.locator('[data-pos-search="true"]');

      await expect(tiles.first()).toBeVisible();
      await expect(page.getByRole('button', { name: /Offline Mode/i })).toHaveCount(0);
      await expect(page.locator('[data-pos-empty-cart="true"]')).toBeVisible();
      expect(await pageSlack(page)).toBeLessThanOrEqual(0);
      await expect(cta).toBeInViewport({ ratio: 1 });
      expect(await tiles.count()).toBeGreaterThanOrEqual(20);

      for (let i = 0; i < 15; i += 1) {
        await tiles.nth(i).click();
      }

      await expect(cta).toBeInViewport({ ratio: 1 });
      expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
      await body.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await expect(page.getByRole('radio', { name: /^Credit$/ })).toBeInViewport({ ratio: 1 });
      await expect(page.getByLabel(/Customer/i)).toBeInViewport({ ratio: 1 });
      expect(await pageSlack(page)).toBeLessThanOrEqual(0);

      const searchBox = await search.boundingBox();
      const ctaBox = await cta.boundingBox();

      if (await catalog.evaluate((el) => el.scrollHeight > el.clientHeight)) {
        await catalog.evaluate((el) => el.scrollTo(0, el.scrollHeight));
        expect(await catalog.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
        expect(await search.boundingBox()).toEqual(searchBox);
        expect(await cta.boundingBox()).toEqual(ctaBox);
      }

      guard.assertClean();
    });
  }

  test('credit warnings, customer picker, and CTA stay visible at 1280x720', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/pos');
    await page.locator('[data-pos-product-id]').first().click();
    await page.keyboard.press('F7');

    await expect(page.getByLabel(/^Customer$/i)).toBeInViewport({ ratio: 1 });
    await expect(page.getByText(/Select a named customer/i)).toBeInViewport();
    await expect(page.locator('[data-pos-checkout-btn="true"]')).toBeInViewport({ ratio: 1 });
    guard.assertClean();
  });

  test('dropdowns portal cleanly and shortcuts popover fits at 1280x720', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/pos');
    await page.locator('[data-pos-product-id]').first().click();
    await page.getByLabel(/Payment Method/i).click();

    const listbox = page.getByRole('listbox');

    await expect(listbox).toBeInViewport({ ratio: 1 });
    expect(await listbox.evaluate((el) => el.closest('[id^="headlessui-portal-root"]') !== null)).toBe(true);

    await page.keyboard.press('Escape');
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
    await page.keyboard.press('?');
    await expect(page.locator('[data-pos-shortcuts-popover="true"]')).toBeInViewport({ ratio: 1 });
    guard.assertClean();
  });

  test('receipt resets cart scroll to top after long cart checkout without shifting CTA', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/pos');

    const tiles = page.locator('[data-pos-product-id]');
    const body = page.locator('[data-pos-cart-body="true"]');
    const cta = page.locator('[data-pos-checkout-btn="true"]');

    for (let i = 0; i < 12; i += 1) {
      await tiles.nth(i).click();
    }

    await body.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    const beforeBox = await cta.boundingBox();

    await page.keyboard.press('F9');

    const receipt = page.locator('[data-pos-last-receipt="true"]');

    await expect(receipt).toBeVisible({ timeout: 15_000 });
    expect(await body.evaluate((el) => el.scrollTop)).toBe(0);
    await expect(receipt.getByRole('button', { name: /80mm PDF/i })).toBeInViewport({ ratio: 1 });
    await expect(page.locator('[data-pos-search="true"]')).toBeFocused();
    expect(await cta.boundingBox()).toEqual(beforeBox);

    await page.keyboard.press('Enter');
    await expect(receipt).toBeHidden();
    guard.assertClean();
  });

  test('mobile keeps search sticky, shows cart bar above nav, and hides bar once cart is in view', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/pos');
    await page.locator('[data-pos-product-id]').first().click();
    await page.evaluate(() => window.scrollTo(0, 400));

    await expect(page.locator('[data-pos-search="true"]')).toBeInViewport();
    const bar = page.locator('[data-pos-mobile-bar="true"]');
    const barBox = await bar.boundingBox();
    const navBox = await page.getByRole('navigation', { name: /mobile/i }).boundingBox();

    expect(barBox).toBeTruthy();
    expect(navBox).toBeTruthy();
    expect((barBox?.y ?? 0) + (barBox?.height ?? 0)).toBeLessThanOrEqual(navBox?.y ?? 0);

    await bar.click();
    await expect(bar).toBeHidden();
    guard.assertClean();
  });
});
