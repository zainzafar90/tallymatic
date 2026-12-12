import { expect, test, type Page } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

const key = crypto.randomUUID().slice(0, 7);
const sku = '001-' + key;
const label = 'Shopify Stock Differences';
const endpoint = '/api/inventory/shopify-stock';
const csv = [
  'SKU,Location,Available (not editable),On hand (current),On hand (new)',
  sku + ',"Main, East",1,5,30',
  'Other,"Main, East",0,1,',
  'Wrong,"Main, East",0,untracked,',
  'Twice,"Main, East",1,1,',
  'Twice,"Main, East",3,3,',
  'Blank,,4,4,',
  sku + ',West,1,4.0123,0',
].join('\n');

async function chooseSnapshot(page: Page, data: string) {
  await page.getByLabel('Shopify inventory CSV').setInputFiles({
    name: 'stock.csv', mimeType: 'text/csv', buffer: Buffer.from(data),
  });
}

async function mapWarehouse(page: Page) {
  const compare = page.getByRole('button', { name: 'Compare Stock' });

  await chooseSnapshot(page, csv);
  await expect(compare).toBeDisabled();
  await page.getByRole('button', { name: 'Shopify Location' }).click();
  await page.getByRole('option', { name: 'Main, East' }).click();
  await expect(compare).toBeDisabled();
  await page.getByRole('button', { name: 'TezAccount Warehouse' }).click();
  await expect(page.getByRole('option', { name: /Quarantine/ })).toHaveCount(0);
  await page.getByRole('option', { name: /Main Shop Stock/ }).click();
  await expect(compare).toBeEnabled();

  return compare;
}

test.beforeAll(async ({ request }) => {
  await enableModulesForE2e(request);
  const created = await request.post('/api/masters/products', {
    data: { name: 'Cotton roll', code: 'FAB-' + key, sku, purchaseCostMajor: '10' },
  });

  expect(created.status(), await created.text()).toBe(201);
  const productId = (await created.json()).product.id;

  for (const qty of [1.0123, 3]) {
    const adjustment = await request.post('/api/inventory/adjustments', {
      data: { productId, qty, direction: 'in', date: new Date().toISOString().slice(0, 10) },
      headers: { 'Idempotency-Key': crypto.randomUUID() },
    });

    expect(adjustment.status(), await adjustment.text()).toBe(201);
  }
});

for (const width of [1440, 375]) {
  test('exact read-only comparison at ' + width, async ({ page }, info) => {
    const guard = attachBrowserErrorGuards(page);
    const reads: string[] = [];
    const unexpected: string[] = [];

    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
    await page.emulateMedia({ colorScheme: width === 375 ? 'dark' : 'light' });

    if (width === 375) {
      await page.goto('/settings?settingsTab=import-plan');
      await page.getByRole('button', { name: 'Connectors & Messaging' }).click();
      await page.getByRole('link', { name: label }).click();
    } else {
      await page.goto('/inventory/warehouses');
      await page.getByRole('button', { name: label }).press('Enter');
    }

    const dialog = page.getByRole('dialog', { name: label });
    const results = dialog.getByRole('region', { name: 'Stock comparison' });

    await expect(dialog.getByRole('heading', { name: label })).toBeVisible();
    page.on('request', request => {
      const url = new URL(request.url());

      if (url.pathname === endpoint) {
        reads.push(request.method());
      }

      if (url.pathname.startsWith('/api/') && (request.method() !== 'GET' || request.url().includes(sku))) {
        unexpected.push(url.pathname);
      }
    });
    await chooseSnapshot(page, 'SKU,Location\nmissing,headers');
    await expect(dialog.getByRole('alert')).toContainText('Check the CSV');
    await page.screenshot({ path: info.outputPath('invalid.png') });
    const compare = await mapWarehouse(page);

    expect(reads).toHaveLength(0);
    await compare.dblclick();
    await expect(results).toBeVisible();
    expect(reads).toEqual(['GET']);
    const row = results.getByRole('listitem').filter({ hasText: sku });

    await expect(row).toContainText('4.0123');
    await expect(row).toContainText('-0.9877');
    await expect(results.getByText('Duplicate CSV SKU')).toHaveCount(2);
    await expect(results.getByText('Missing Location')).toBeVisible();
    await expect(results.getByText('Unmapped SKU')).toBeVisible();
    await expect(results.getByText('Invalid quantity')).toBeVisible();
    await expect(dialog).toContainText('1 excluded by Location');
    await results.getByRole('searchbox').click();
    await results.getByRole('button', { name: /Differences/ }).click();
    await expect(results.getByRole('listitem')).toHaveCount(1);
    await row.scrollIntoViewIfNeeded();
    await expect(row).toBeInViewport({ ratio: 1 });
    expect(await results.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('difference.png'), animations: 'disabled' });

    await dialog.getByRole('button', { name: 'Shopify Location' }).click();
    await page.getByRole('option', { name: 'West' }).click();
    await expect(results).toHaveCount(0);
    await compare.click();
    await expect(row).toContainText('Matched');
    await results.getByRole('searchbox').fill('x'.repeat(300));
    await expect(results).toContainText('No rows match');
    await dialog.getByRole('button', { name: 'Change CSV' }).click();
    await expect(results).toHaveCount(0);
    await expect(dialog.getByLabel('Shopify inventory CSV')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(unexpected).toEqual([]);
    guard.assertClean();
  });
}

test('a failed Warehouse read hides stale results and retry uses the same snapshot', async ({ page }) => {
  const guard = attachBrowserErrorGuards(page);

  await page.goto('/inventory/warehouses?shopifyStock=1');
  const compare = await mapWarehouse(page);
  const results = page.getByRole('region', { name: 'Stock comparison' });

  await compare.click();
  await expect(results).toBeVisible();
  await page.route(url => url.pathname === endpoint, route => route.fulfill({ status: 403, json: { error: 'Unavailable' } }), { times: 1 });
  await compare.click();
  await expect(page.getByRole('alert')).toContainText('Could not read Warehouse Stock');
  await expect(results).toHaveCount(0);
  await page.getByRole('button', { name: /Retry|Try again/i }).click();
  await expect(results).toContainText('-0.9877');
  guard.assertClean({ allowHttpStatuses: [403] });
});

test('Available exports and legacy columns never claim an on-hand difference', async ({ page }, info) => {
  const guard = attachBrowserErrorGuards(page);
  const dialog = page.getByRole('dialog', { name: label });
  const results = dialog.getByRole('region', { name: 'Stock comparison' });

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/inventory/warehouses?shopifyStock=1');
  await dialog.getByRole('button', { name: 'TezAccount Warehouse' }).click();
  await page.getByRole('option', { name: /Main Shop Stock/ }).click();

  for (const text of [
    'Handle,Title,SKU,East,West\nfabric,Cotton,' + sku + ',1,5',
    'SKU,Location,Available\n' + sku + ',East,1',
  ]) {
    await chooseSnapshot(page, text);
    await expect(dialog).toContainText('Available excludes committed');
    await dialog.getByRole('button', { name: 'Shopify Location' }).click();
    await page.getByRole('option', { name: 'East' }).click();
    await dialog.getByRole('button', { name: 'Compare Stock' }).click();
    await results.getByRole('button', { name: /Available only/ }).click();
    await expect(results.getByRole('listitem')).toContainText(sku);
    await expect(results.getByRole('listitem').locator('dd')).toHaveText(['1', /4.0123/, '—']);
    await expect(results.getByRole('button', { name: /Differences|Matches/ })).toHaveCount(0);
    await expect(results).toContainText('cannot establish an on-hand difference');
    await results.getByRole('listitem').scrollIntoViewIfNeeded();
    await expect(results.getByRole('listitem')).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath('available.png'), animations: 'disabled' });
    await dialog.getByRole('button', { name: 'Change CSV' }).click();
  }

  guard.assertClean();
});

test('scans a large multi-location export before materializing the chosen rows', async ({ page }) => {
  const guard = attachBrowserErrorGuards(page);
  const title = 'Cotton'.repeat(35);
  const rows = Array.from({ length: 3400 }, (_, i) =>
    ['East', 'West', 'North'].map(place => [title, i ? 'TEST-' + i : sku, place, 1, 5, ''].join(',')).join('\n'));
  const data = 'Title,SKU,Location,Available (not editable),On hand (current),On hand (new)\n' + rows.join('\n');

  await page.goto('/inventory/warehouses?shopifyStock=1');
  await chooseSnapshot(page, data);
  await page.getByRole('button', { name: 'Shopify Location' }).click();
  await page.getByRole('option', { name: 'North' }).click();
  await expect(page.getByRole('dialog')).toContainText('CSV rows 10200 · 6800 excluded by Location');
  await page.getByRole('button', { name: 'TezAccount Warehouse' }).click();
  await page.getByRole('option', { name: /Main Shop Stock/ }).click();
  await page.getByRole('button', { name: 'Compare Stock' }).click();
  await page.getByRole('button', { name: /Differences · 1/ }).click();
  await expect(page.getByRole('region', { name: 'Stock comparison' })).toContainText('-0.9877');
  guard.assertClean();
});
