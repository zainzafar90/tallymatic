import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('Price Lists keep draft rates across filters and edit only the chosen Customer', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const key = crypto.randomUUID().slice(0, 8).toUpperCase();
  const tier = `Counter ${key}`;
  const first = `PA${key}`;
  const second = `PB${key}`;

  await enableModulesForE2e(request);

  const list = await request.post('/api/inventory/price-lists', { data: { name: tier } });
  expect(list.status(), await list.text()).toBe(201);
  const { priceList } = (await list.json()) as { priceList: { id: string } };
  const url = `/api/inventory/price-lists/${priceList.id}`;

  try {
    for (const code of [first, second]) {
      const product = await request.post('/api/masters/products', {
        data: { code, name: 'Panel ' + code, salePriceMajor: '1000.00', purchaseCostMajor: '400' },
      });
      const buyer = await request.post('/api/masters/customers', {
        data: { businessName: 'Buyer ' + code, priceListId: priceList.id },
      });

      expect(product.status(), await product.text()).toBe(201);
      expect(buyer.status(), await buyer.text()).toBe(201);
    }

    await page.clock.install();
    await page.goto('/inventory/price-lists');
    await page.getByLabel('Search price lists').fill(key);
    await page.getByRole('button', { name: new RegExp(tier) }).click();
    await expect(page.getByRole('heading', { name: tier, exact: true })).toBeVisible();

    const filter = page.getByPlaceholder(/Filter products by name or code/);
    const rate = (code: string) => page.getByRole('spinbutton', { name: 'Custom Rate ' + code });

    await filter.fill(first);
    const override = page.getByRole('checkbox', { name: 'Override Discounts ' + first });

    await expect(override).toBeDisabled();
    await expect(override).not.toBeChecked();
    await rate(first).fill('850.75');
    await expect(override).toBeEnabled();
    await override.uncheck();
    await filter.fill(second);
    await rate(second).fill('900.05');
    await expect(rate(first)).toHaveCount(0);
    await page.getByRole('button', { name: 'Save Rates' }).click();
    await expect(page.getByRole('button', { name: 'Remove custom rate for Panel ' + second })).toBeVisible();
    await page.getByRole('button', { name: 'Custom rates only' }).click();
    await filter.clear();
    await expect(rate(first)).toHaveValue('850.75');
    await expect(rate(second)).toHaveValue('900.05');

    const customers = page.getByLabel('Search customers by name or account');
    const buyer = (code: string) => page.getByRole('checkbox', { name: new RegExp('Buyer ' + code) });

    await customers.fill(first);
    await expect(buyer(second)).toHaveCount(0);
    await expect(buyer(first)).toBeChecked();

    const [updated] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith(url + '/customers') && response.request().method() === 'PUT'),
      buyer(first).click(),
    ]);

    expect(updated.status()).toBe(200);
    await expect(buyer(first)).not.toBeChecked();
    await expect(buyer(first)).toBeEnabled();

    const remove = page.getByRole('button', { name: 'Remove custom rate for Panel ' + second });

    await expect(remove).toBeEnabled();
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    await filter.fill(first);
    await customers.fill(second);
    await expect(remove).toBeDisabled();
    await expect(rate(second)).toBeDisabled();
    await expect(buyer(first)).toBeDisabled();
    await page.clock.resume();
    await expect(remove).toHaveCount(0);
    await expect(rate(first)).toBeEnabled();
    await expect(buyer(second)).toBeChecked();
    await page.goto(page.url() + '&ratePage=7&customerPage=7');
    await expect(buyer(second)).toBeChecked();
    await expect(rate(first)).toHaveValue('850.75');
    await expect(page).not.toHaveURL(/(customerPage|ratePage)=7/);
    guard.assertClean();
  } finally {
    await request.patch(url, { data: { status: 'inactive' } });
  }
});
