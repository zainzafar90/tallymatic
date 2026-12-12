import { expect, test } from '@playwright/test';
import { seedWebsiteOrders } from '../apps/api/src/__tests__/shopify-orders-browser.fixture.js';
import { branchStorageKey } from '../apps/web/src/app/active-branch.js';
import { todayPktIsoDate } from '../apps/web/src/app/format-date.js';
import { attachBrowserErrorGuards, getActiveOrgId, getE2eAppDb } from './e2e-helpers.js';

const day = todayPktIsoDate();
let fixture: Awaited<ReturnType<typeof seedWebsiteOrders>>;

test.beforeAll(async ({ request }) => {
  fixture = await seedWebsiteOrders(getE2eAppDb(), await getActiveOrgId(request), day);
});

test.afterAll(async () => {
  await fixture?.cleanup();
});

test('An alternate Branch shows only its own imports and explains the normal Shopify destination', async ({ page }) => {
  const guard = attachBrowserErrorGuards(page);

  await page.addInitScript(({ key, id }) => localStorage.setItem(key, id), {
    key: branchStorageKey(fixture.organizationId), id: fixture.alternate,
  });
  await page.goto('/settings?settingsTab=import-plan');
  await page.getByRole('button', { name: 'Website Orders' }).click();

  const dialog = page.getByRole('dialog', { name: 'Shopify Overview' });

  await expect(dialog.getByRole('status')).toHaveText('Linked Website Orders · 0 · Alternate counter');
  await expect(dialog).toContainText('Shopify imports normally go to the default Branch.');
  await expect(dialog.getByRole('listitem')).toHaveCount(0);
  guard.assertClean();
});

for (const width of [1440, 375]) {
  test('Shopify Overview and Website Orders at ' + width, async ({ page }, info) => {
    const guard = attachBrowserErrorGuards(page);
    const calls: string[] = [];

    page.on('request', req => {
      if (req.url().includes('shopify')) {
        calls.push(req.method() + ' ' + new URL(req.url()).pathname);
      }
    });
    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
    await page.goto('/settings?settingsTab=import-plan');
    await page.getByRole('button', { name: width === 375 ? 'Shopify Overview' : 'Website Orders' }).click();

    const dialog = page.getByRole('dialog', { name: 'Shopify Overview' });
    const status = dialog.getByRole('status');
    const search = dialog.getByRole('searchbox', { name: 'Shopify or Sales Order number' });
    const summary = dialog.getByRole('group', { name: 'Order values by status' });

    await expect(status).toContainText('Website Orders · 26');
    await expect(dialog).toContainText('reused order numbers may be missing');
    await dialog.getByRole('button', { name: 'Next' }).click();
    await expect(dialog.getByRole('listitem')).toHaveCount(1);
    await expect(status).toContainText('Website Orders · 26');
    await dialog.getByLabel('Date range', { exact: true }).click();
    await page.getByRole('option', { name: 'Today', exact: true }).click();
    await expect(status).toContainText('Website Orders · 3');
    await expect(summary).toContainText('PKR 17,000.75');
    await expect(summary).toContainText('PKR 2,750.50');
    await expect(dialog.getByRole('listitem')).toHaveCount(3);
    await expect(dialog.getByRole('listitem').first()).toContainText('#8210');
    await expect(dialog.getByRole('listitem').first()).toContainText(day + ' 09:44:00 PKT');
    await expect(dialog).not.toContainText('unverified');
    await expect(dialog.getByRole('link', { name: 'SO-WEB-1840' })).toHaveAttribute('href', '/sales/orders?q=SO-WEB-1840');
    await dialog.getByLabel('Date range', { exact: true }).evaluate(el => el.scrollIntoView({ block: 'center' }));
    expect(await dialog.evaluate(el => Array.from(el.querySelectorAll('ul, li')).every(row => row.scrollWidth <= row.clientWidth))).toBe(true);
    for (const label of ['From', 'To']) {
      const date = dialog.getByRole('button', { name: label, exact: true }).locator('span');

      expect(await date.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    }

    if (width === 375) {
      await page.screenshot({ path: info.outputPath('website-filters-375.png') });
      await dialog.getByRole('listitem').last().evaluate(el => el.scrollIntoView({ block: 'end' }));
    }

    await page.screenshot({ path: info.outputPath('website-' + width + '.png') });

    await dialog.getByRole('button', { name: 'Sales Order status' }).click();
    await page.getByRole('option', { name: 'Dispatched', exact: true }).click();
    await expect(status).toContainText('Website Orders · 1');
    await expect(dialog.getByRole('listitem')).toContainText('#8209');
    await expect(summary).not.toContainText('17,000.75');
    await search.fill('no-match');
    await expect(dialog).toContainText('No linked Website Orders');
    await search.fill('#8209');
    await expect(dialog.getByRole('listitem')).toHaveCount(1);
    await search.fill('so-web-1839');
    await expect(dialog.getByRole('listitem')).toContainText('#8209');
    expect(page.url()).not.toContain('1839');

    const refresh = page.waitForResponse(response => response.url().includes('/api/platform/shopify-orders'));

    await dialog.getByRole('button', { name: 'Refresh' }).click();
    expect((await refresh).ok()).toBe(true);
    expect(new Set(calls)).toEqual(new Set(['GET /api/platform/shopify-orders']));
    await dialog.getByRole('link', { name: 'SO-WEB-1839' }).click();
    await expect(page).toHaveURL(/sales\/orders\?q=SO-WEB-1839/);
    await expect(page.getByText(/^SO-WEB-1839 ·/)).toBeVisible();
    guard.assertClean();
  });
}
