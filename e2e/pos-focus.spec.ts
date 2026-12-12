import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test.describe('POS focus between controls', () => {
  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);
  });

  test('arrow keys stay inside the control that has focus', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.goto('/pos');

    const search = page.locator('[data-pos-search="true"]');
    const tiles = page.locator('[data-pos-product-id]');
    const cash = page.getByRole('radio', { name: 'Cash' });
    const credit = page.getByRole('radio', { name: 'Credit' });

    await expect(tiles.first()).toBeVisible();
    await page.keyboard.press('Enter');

    await cash.focus();
    await page.keyboard.press('ArrowRight');
    await expect(credit).toBeFocused();
    await expect(credit).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('ArrowLeft');
    await expect(cash).toBeFocused();
    await expect(cash).toHaveAttribute('aria-checked', 'true');
    await expect(credit).toHaveAttribute('tabindex', '-1');

    const increase = page.locator('[data-pos-cart-body] button[aria-label^="Increase"]').first();

    await increase.focus();
    await page.keyboard.press('ArrowDown');
    await expect(increase).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(search).toBeFocused();
    guard.assertClean();
  });

  test('removing a cart line moves focus to the next line, then to search', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.goto('/pos');

    const search = page.locator('[data-pos-search="true"]');
    const tiles = page.locator('[data-pos-product-id]');
    const removeButtons = page.locator('[data-pos-line-control="remove"]');
    const decreaseButtons = page.locator('[data-pos-line-control="decrease"]');

    await expect(tiles.first()).toBeVisible();
    await tiles.nth(0).click();
    await tiles.nth(1).click();
    await tiles.nth(2).click();
    await expect(removeButtons).toHaveCount(3);

    await removeButtons.nth(0).click();
    await expect(removeButtons).toHaveCount(2);
    await expect(removeButtons.nth(0)).toBeFocused();

    await decreaseButtons.nth(1).focus();
    await page.keyboard.press('Enter');
    await expect(decreaseButtons).toHaveCount(1);
    await expect(decreaseButtons.nth(0)).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(page.locator('[data-pos-empty-cart="true"]')).toBeVisible();
    await expect(search).toBeFocused();
    guard.assertClean();
  });

  test('clicking outside the receipt keeps it open with New Sale focused', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.goto('/pos');

    const search = page.locator('[data-pos-search="true"]');
    const dialog = page.locator('[data-pos-receipt-dialog="true"]');
    const newSale = page.locator('[data-pos-new-sale="true"]');

    await expect(page.locator('[data-pos-product-id]').first()).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-pos-checkout-btn="true"]')).toBeEnabled();
    await page.keyboard.press('F9');
    await expect(dialog).toBeVisible();
    await expect(newSale).toBeFocused();

    await page.mouse.click(8, 8);
    await expect(dialog).toBeVisible();
    await expect(newSale).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(search).toBeFocused();
    guard.assertClean();
  });
});
