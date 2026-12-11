import { expect, test, type Page } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

async function holdPosCode(page: Page): Promise<() => void> {
  let release = () => undefined as void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route((url) => url.pathname.includes('/assets/pos-page-'), async (route) => {
    await gate;
    await route.continue();
  });

  return release;
}

test.describe('POS loading skeleton', () => {
  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);
  });

  test('on a desktop it shows the product grid and cart column where the real ones land', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    const release = await holdPosCode(page);

    await page.goto('/pos');
    const skeletonCart = page.locator('[data-pos-skeleton-cart="true"]');

    await expect(page.locator('[data-pos-skeleton-layout="workstation"]')).toBeVisible();
    await expect(page.locator('[data-pos-skeleton-layout="handheld"]')).toBeHidden();
    const skeletonBox = await skeletonCart.boundingBox();

    release();
    const cart = page.locator('[data-pos-cart-layout="workstation"]');

    await expect(cart).toBeVisible();
    const cartBox = await cart.boundingBox();

    expect(Math.abs((skeletonBox?.x ?? 0) - (cartBox?.x ?? -99))).toBeLessThanOrEqual(2);
    expect(Math.abs((skeletonBox?.width ?? 0) - (cartBox?.width ?? -99))).toBeLessThanOrEqual(2);
    expect(Math.abs((skeletonBox?.height ?? 0) - (cartBox?.height ?? -99))).toBeLessThanOrEqual(4);
    guard.assertClean();
  });

  test('on a phone it shows search and the cart card, never a product grid', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.setViewportSize({ width: 390, height: 844 });
    const release = await holdPosCode(page);

    await page.goto('/pos');
    await expect(page.locator('[data-pos-skeleton-layout="handheld"]')).toBeVisible();
    await expect(page.locator('[data-pos-skeleton-layout="workstation"]')).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    release();
    await expect(page.locator('[data-pos-cart-layout="handheld"]')).toBeVisible();
    guard.assertClean();
  });
});
