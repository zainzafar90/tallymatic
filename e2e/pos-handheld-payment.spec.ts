import { expect, test, type Page } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';
import { acceptedWorkflowEvents } from './workflow-events.js';

test.use({ hasTouch: true });

async function phoneCartWithOneItem(page: Page, viewport: { width: number; height: number }) {
  const res = await page.request.get('/api/masters/search?type=products&q=&inStock=1&limit=1');
  const body = (await res.json()) as { items: Array<{ name: string }> };
  const search = page.locator('[data-pos-search="true"]');

  await page.setViewportSize(viewport);
  await page.goto('/pos');
  await search.fill(body.items[0]?.name ?? '');
  await page.locator('[data-pos-handheld-item]').first().tap();
  await expect(page.locator('[data-pos-line-control="remove"]')).toHaveCount(1);

  return {
    summary: page.locator('[data-pos-payment-summary="true"]'),
    sheet: page.locator('[data-pos-payment-sheet="true"]'),
    cta: page.locator('[data-pos-checkout-btn="true"]'),
  };
}

test.describe('POS phone payment sheet', () => {
  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);
  });

  for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 640 }]) {
    test(`the footer shows only payment summary and Complete Sale at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      const guard = attachBrowserErrorGuards(page);
      const { summary, cta } = await phoneCartWithOneItem(page, viewport);

      await expect(page.getByLabel('Amount Received')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Payment Method' })).toHaveCount(0);
      await expect(summary).toContainText('Cash Till');
      await expect(summary).toContainText('Exact amount');
      await expect(summary).toBeInViewport({ ratio: 1 });
      await expect(cta).toBeInViewport({ ratio: 1 });
      guard.assertClean();
    });
  }

  test('a card sale with cash handed over is set in the sheet and lands on the receipt', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const events = acceptedWorkflowEvents(page);
    const { summary, sheet, cta } = await phoneCartWithOneItem(page, { width: 390, height: 844 });

    await summary.tap();
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Payment Method' }).tap();
    await page.getByRole('option', { name: 'Card / POS' }).tap();
    await sheet.getByLabel('Amount Received').fill('50000');
    await page.locator('[data-pos-payment-done="true"]').tap();

    await expect(sheet).toBeHidden();
    await expect(summary).toContainText('Card / POS');
    await expect(summary).toContainText('50,000');
    await expect(page.getByText('Change Due')).toBeVisible();
    await cta.tap();

    const dialog = page.locator('[data-pos-receipt-dialog="true"]');

    await expect(dialog).toContainText('Card / POS');
    await expect.poll(() => events).toEqual(expect.arrayContaining([
      { workflow: 'pos_checkout', layout: 'mobile', outcome: 'started', retry: false },
      { workflow: 'pos_checkout', layout: 'mobile', outcome: 'success', retry: false, durationMs: expect.any(Number) },
    ]));
    await page.locator('[data-pos-new-sale="true"]').tap();
    await expect(summary).toContainText('Cash Till');
    await expect(summary).toContainText('Exact amount');
    guard.assertClean();
  });

  test('the keyboard Go key closes the sheet without completing the sale', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    let checkouts = 0;

    page.on('request', (req) => {
      checkouts += req.url().includes('/api/pos/checkout') ? 1 : 0;
    });
    const { summary, sheet } = await phoneCartWithOneItem(page, { width: 390, height: 844 });

    await summary.tap();
    await sheet.getByLabel('Amount Received').fill('100000');
    await sheet.getByLabel('Amount Received').press('Enter');
    await expect(sheet).toBeHidden();
    await page.waitForTimeout(300);
    expect(checkouts).toBe(0);
    guard.assertClean();
  });

  test('a bad amount flags the summary and blocks Complete Sale', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const { summary, sheet, cta } = await phoneCartWithOneItem(page, { width: 390, height: 844 });

    await summary.tap();
    await sheet.getByLabel('Amount Received').fill('1,000');
    await expect(sheet.getByRole('alert')).toContainText('valid number');
    await page.locator('[data-pos-payment-done="true"]').tap();

    await expect(summary).toHaveAttribute('data-attention', 'true');
    await expect(cta).toBeDisabled();
    guard.assertClean();
  });
});
