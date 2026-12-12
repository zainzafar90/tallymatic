import { expect, test, type Page } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';
import { acceptedWorkflowEvents } from './workflow-events.js';

const key = `Q${Date.now()}`;
const member = `Buyer ${key}`;
const retailTier = `Retail ${key}`;
const checkout = (page: Page) => page.waitForResponse(r => r.url().endsWith('/api/pos/checkout'));

async function addDisplay(page: Page) {
  await page.goto('/pos');
  await page.locator('[data-pos-search="true"]').fill(key);
  await page.getByRole('button', { name: new RegExp(`Display ${key}`) }).first().click();

  const pay = page.locator('[data-pos-checkout-btn="true"]');

  await expect(pay).toBeEnabled();
  await expect(pay).toContainText('1,000.00');

  return pay;
}

test.describe('POS accepted prices', () => {
  const listIds: string[] = [];
  let productId = '';

  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);

    const product = await request.post('/api/masters/products', {
      data: { code: key, name: `Display ${key}`, salePriceMajor: '1200', purchaseCostMajor: '300' },
    });

    expect(product.status(), await product.text()).toBe(201);
    productId = (await product.json()).product.id;

    const stock = await request.post('/api/inventory/adjustments', {
      headers: { 'Idempotency-Key': key },
      data: { productId, direction: 'in', qty: 2, date: new Date().toISOString().slice(0, 10), unitCostMajor: '300' },
    });

    expect(stock.status(), await stock.text()).toBe(201);

    for (const isDefault of [true, false]) {
      const tier = await request.post('/api/inventory/price-lists', {
        data: {
          name: isDefault ? retailTier : `Dealer ${key}`, isDefault,
          items: [{ productId, customPriceMajor: isDefault ? '1000' : '850', overrideDiscounts: isDefault }],
        },
      });

      expect(tier.status(), await tier.text()).toBe(201);
      listIds.push((await tier.json()).priceList.id);
    }

    const customer = await request.post('/api/masters/customers', {
      data: { businessName: member, defaultDiscountPct: 10, priceListId: listIds[1] },
    });

    expect(customer.status(), await customer.text()).toBe(201);
  });

  test.afterAll(async ({ request }) => {
    if (productId) {
      await request.patch(`/api/masters/products/${productId}`, { data: { status: 'inactive' } });
    }

    for (const id of listIds) {
      await request.patch(`/api/inventory/price-lists/${id}`, { data: { status: 'inactive' } });
    }
  });

  test('Auto stays distinct from explicit default and F9 waits for pricing', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const events = acceptedWorkflowEvents(page);
    const pay = await addDisplay(page);

    await page.locator('#pos-customer-input').fill(member);
    await page.getByRole('option', { name: new RegExp(member) }).click();
    await expect(pay).toContainText('765.00');

    const tier = page.getByLabel('Price Tier');
    let release = () => {};
    const paused = new Promise<void>((resolve) => {
      release = resolve;
    });
    let posted = 0;

    page.on('request', req => {
      if (req.url().endsWith('/api/pos/checkout')) {
        posted += 1;
      }
    });
    await page.route(url => url.pathname.startsWith('/api/pos/customer-prices/') && url.searchParams.get('priceListId') === listIds[0],
      async route => {
        await paused;
        await route.continue();
      });
    await tier.click();
    await page.getByRole('option', { name: retailTier }).click();
    await expect(pay).toBeDisabled();
    await page.keyboard.press('F9');
    release();
    await expect(pay).toBeEnabled();
    await expect(pay).toContainText('1,000.00');
    expect(posted).toBe(0);
    await tier.click();
    await page.getByRole('option', { name: 'Auto' }).click();
    await expect(pay).toContainText('765.00');

    const collector = '**/api/public/client-events';
    const attempt = { workflow: 'pos_checkout', layout: 'desktop', retry: false };

    await expect.poll(() => events).toContainEqual({ ...attempt, outcome: 'blocked', durationMs: expect.any(Number) });
    await page.route(collector, route => route.fulfill({ status: 429 }), { times: 1 });
    const throttled = page.waitForResponse(response => response.url().endsWith('/api/public/client-events') && response.status() === 429);
    const [sale, rejected] = await Promise.all([checkout(page), throttled, page.keyboard.press('F9')]);

    expect(rejected.request().postDataJSON()).toMatchObject({ ...attempt, outcome: 'started' });
    expect((await sale.json()).receipt.totalMinor).toBe('76500');
    await expect(page.locator('[data-pos-receipt-dialog="true"]')).toContainText('765.00');
    await expect.poll(() => events).toContainEqual({ ...attempt, outcome: 'success', durationMs: expect.any(Number) });
    expect(posted).toBe(1);
    guard.assertClean({ allowHttpStatuses: [429] });
  });

  test('stale offline price needs explicit confirmation and replays the revised quote once', async ({ page, request }) => {
    const guard = attachBrowserErrorGuards(page);
    const events = acceptedWorkflowEvents(page);

    await addDisplay(page);
    await page.context().setOffline(true);
    await page.keyboard.press('F9');
    await expect(page.getByRole('button', { name: /Sync Queue \(1\)/ })).toBeVisible();
    expect(events).toHaveLength(0);

    const price = await request.put(`/api/inventory/price-lists/${listIds[0]}/rates`, {
      data: { items: [{ productId, customPriceMajor: '1150', overrideDiscounts: true }] },
    });

    expect(price.status()).toBe(200);

    const [rejected] = await Promise.all([checkout(page), page.context().setOffline(false)]);

    expect(rejected.status()).toBe(412);
    await expect(page.getByRole('alert')).toContainText('needs attention');

    const review = page.getByRole('button', { name: 'Review prices' });

    const dismissed = page.waitForEvent('dialog').then(async dialog => {
      await dialog.dismiss();

      return dialog.message();
    });

    await review.click();
    expect(await dismissed).toContain('1000.00 → 1150.00');
    await expect(review).toBeVisible();

    page.once('dialog', dialog => dialog.accept());

    const [accepted] = await Promise.all([checkout(page), review.click()]);

    expect(accepted.status()).toBe(201);
    expect((await accepted.json()).receipt.totalMinor).toBe('115000');
    expect(accepted.request().postDataJSON().clientOfflineId).toBe(rejected.request().postDataJSON().clientOfflineId);
    await expect(page.getByRole('button', { name: /Sync Queue/ })).toHaveCount(0);
    await expect.poll(() => events).toEqual(expect.arrayContaining([
      { workflow: 'pos_checkout', layout: 'desktop', outcome: 'queued', retry: false, durationMs: expect.any(Number) },
      { workflow: 'pos_queue', layout: 'desktop', outcome: 'pending', depth: 1, oldestAgeMs: expect.any(Number) },
      { workflow: 'pos_sync', layout: 'desktop', outcome: 'failure', retry: false, durationMs: expect.any(Number) },
      { workflow: 'pos_sync', layout: 'desktop', outcome: 'success', retry: true, durationMs: expect.any(Number) },
    ]));
    guard.assertClean({ allowHttpStatuses: [412] });
  });
});
