import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

const RAIL = '[data-sidebar-rail]';

test.describe('Desktop sidebar icon rail', () => {
  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);
  });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page.locator('[data-sidebar-group="sales"]')).toBeVisible();
  });

  test('collapsing shrinks the sidebar to icons, widens the page, and survives a reload', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const rail = page.locator(RAIL);
    const main = page.locator('main > div').first();
    const wideStart = (await main.boundingBox())?.width ?? 0;

    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await expect(rail).toHaveAttribute('data-sidebar-rail', 'collapsed');
    await expect.poll(async () => (await rail.boundingBox())?.width).toBe(64);
    await expect.poll(async () => (await main.boundingBox())?.width ?? 0).toBeGreaterThan(wideStart);

    const dashboard = page.getByRole('button', { name: 'Dashboard', exact: true });

    await expect(dashboard).toHaveAttribute('title', 'Dashboard');
    await expect(dashboard.locator('span', { hasText: 'Dashboard' }).last()).toHaveCSS('opacity', '0');
    await expect(page.getByRole('button', { name: 'Dark' })).toHaveCount(0);

    await page.reload();
    await expect(rail).toHaveAttribute('data-sidebar-rail', 'collapsed');
    await page.getByRole('button', { name: 'Expand sidebar' }).click();
    await expect.poll(async () => (await rail.boundingBox())?.width).toBe(256);
    await expect(page.getByRole('button', { name: 'Dark' })).toBeVisible();
    guard.assertClean();
  });

  test('a group icon in the rail opens the sidebar with that group expanded', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const sales = page.locator('[data-sidebar-group="sales"] > button');

    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await expect(sales).toHaveAttribute('aria-expanded', 'false');
    await sales.click();

    await expect(page.locator(RAIL)).toHaveAttribute('data-sidebar-rail', 'expanded');
    await expect(sales).toHaveAttribute('aria-expanded', 'true');
    const invoices = page.locator('[data-sidebar-group="sales"]').getByRole('button', { name: 'Invoices', exact: true });

    await invoices.click();
    await expect(invoices).toHaveAttribute('aria-current', 'page');
    guard.assertClean();
  });

  test('a collapsed rail never shrinks the phone drawer', async ({ page }) => {
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Open navigation' }).click();

    await expect(page.getByRole('dialog').getByText('Dashboard', { exact: true })).toHaveCSS('opacity', '1');
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Collapse sidebar' })).toHaveCount(0);
  });
});
