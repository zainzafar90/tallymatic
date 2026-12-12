import { expect, test, type Route } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

let tierId: string | undefined;

test.afterEach(async ({ request }) => {
  if (tierId) {
    await request.patch('/api/inventory/price-lists/' + tierId, { data: { status: 'inactive' } });
    tierId = undefined;
  }
});

test('Combined Sale previews a new tier, retries a failed lookup and posts exactly the reviewed price', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const name = 'Tier ' + suffix;
  const productName = 'Screen ' + suffix;
  const customerName = 'Repair shop ' + suffix;
  const invoices = '/api/sales/invoices';

  await enableModulesForE2e(request);

  const buyer = await request.post('/api/masters/customers', { data: { businessName: customerName, isTaxFiler: true } });
  const productRes = await request.post('/api/masters/products', {
    data: { code: 'CS-' + suffix, name: productName, salePriceMajor: '1200', purchaseCostMajor: '700' },
  });

  expect(buyer.status(), await buyer.text()).toBe(201);
  expect(productRes.status(), await productRes.text()).toBe(201);

  const { customer } = (await buyer.json()) as { customer: { id: string } };
  const { product } = (await productRes.json()) as { product: { id: string } };
  const stock = await request.post('/api/inventory/adjustments', {
    data: { direction: 'in', productId: product.id, qty: 12, date: new Date().toISOString().slice(0, 10), unitCostMajor: '700' },
  });
  const rates = (customPriceMajor: string) => [{ productId: product.id, customPriceMajor, overrideDiscounts: true }];
  const list = await request.post('/api/inventory/price-lists', { data: { name, items: rates('850.25') } });

  expect(stock.status(), await stock.text()).toBe(201);
  expect(list.status(), await list.text()).toBe(201);
  tierId = ((await list.json()) as { priceList: { id: string } }).priceList.id;

  await page.goto('/khata?party=' + customer.id);
  await expect(page.getByRole('heading', { name: customerName })).toBeVisible();
  await page.getByRole('button', { name: 'New Bill' }).first().click();

  const dialog = page.getByRole('dialog');
  const tier = dialog.getByLabel('Price Tier');
  const rate = dialog.getByLabel('Rate', { exact: true });
  const post = dialog.getByRole('button', { name: 'Post Combined Invoice' });

  await tier.click();
  await page.getByRole('option', { name: 'Tier: Standard' }).click();
  await dialog.getByPlaceholder('Type to search product...').fill(suffix);
  await page.getByRole('option', { name: new RegExp(productName) }).click();
  await dialog.getByLabel('Qty').fill('2');
  await expect(dialog.getByText(/Total:.*2,400\.00/)).toBeVisible();
  await rate.focus();
  await rate.press('Tab');
  await expect(post).toBeEnabled();

  const blocked = new Promise<Route>((resolve) => {
    void page.route('**/api/sales/invoices/preview', (route) => resolve(route), { times: 1 });
  });

  await tier.click();
  await page.getByRole('option', { name }).click();

  const pending = await blocked;

  await expect(post).toBeDisabled();
  await expect(dialog.getByText(/2,400\.00/)).toBeHidden();
  await pending.fulfill({ status: 409, json: { error: 'Price unavailable' } });
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(post).toBeDisabled();
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(rate).toHaveValue('850.25');
  await expect(dialog.getByText(/Total:.*1,700\.50/)).toBeVisible();

  const reprice = await request.put('/api/inventory/price-lists/' + tierId + '/rates', { data: { items: rates('800.05') } });

  expect(reprice.status(), await reprice.text()).toBe(200);

  const rejected = page.waitForResponse(res => res.url().endsWith(invoices) && res.request().method() === 'POST');

  await post.click();
  expect((await rejected).status()).toBe(409);
  await expect(rate).toHaveValue('800.05');
  await expect(dialog.getByText(/Total:.*1,600\.10/)).toBeVisible();

  const accepted = page.waitForResponse(res => res.url().endsWith(invoices) && res.request().method() === 'POST');

  await post.click();

  const res = await accepted;
  const submitted = res.request().postDataJSON() as { lines: Array<Record<string, unknown>> };

  expect(res.status(), await res.text()).toBe(201);
  expect(submitted).toMatchObject({ priceListId: tierId, expectedTotalMinor: '160010', customerId: customer.id });
  expect(submitted.lines[0]).not.toHaveProperty('unitPriceMajor');
  await expect(dialog).toBeHidden();

  const { invoiceId } = (await res.json()) as { invoiceId: string };
  const details = await request.get(invoices + '/' + invoiceId + '/detail');

  expect(await details.json()).toMatchObject({
    invoice: { total: 1600.10, priceListId: tierId },
    lines: [{ productId: product.id, qty: 2, unitPrice: 800.05, priceSource: 'price_list', lineTotal: 1600.10 }],
  });
  guard.assertClean({ allowHttpStatuses: [409] });
});
