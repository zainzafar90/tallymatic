import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

for (const mode of ['Cash', 'Credit']) {
  test(mode + ' Sales Invoice retries a failed preview, warns below cost and posts the reviewed amount', async ({ page, request }) => {
    const guard = attachBrowserErrorGuards(page);
    const suffix = crypto.randomUUID().slice(0, 8);
    const productName = 'Display ' + suffix;
    const customerName = 'Dealer ' + suffix;

    await enableModulesForE2e(request);

    const buyer = await request.post('/api/masters/customers', { data: { businessName: customerName, isTaxFiler: true } });
    const product = await request.post('/api/masters/products', {
      data: { code: 'DSP-' + suffix, name: productName, salePriceMajor: '1100', purchaseCostMajor: '900' },
    });

    expect(buyer.status(), await buyer.text()).toBe(201);
    expect(product.status(), await product.text()).toBe(201);

    const { id } = ((await product.json()) as { product: { id: string } }).product;
    const stock = await request.post('/api/inventory/adjustments', {
      data: { direction: 'in', productId: id, qty: 12, date: new Date().toISOString().slice(0, 10), unitCostMajor: '900' },
    });

    expect(stock.status(), await stock.text()).toBe(201);
    await page.goto('/sales/invoices/new');
    await page.getByLabel(/^Customer$/).first().fill(suffix);
    await page.getByRole('option', { name: new RegExp(customerName) }).click();
    await page.getByRole('radio', { name: mode, exact: true }).click();
    await page.getByLabel(/^Product/).first().fill(suffix);
    await page.getByRole('option', { name: new RegExp(productName) }).click();

    const rate = page.getByPlaceholder('Auto', { exact: true });
    const warning = page.getByText(/below purchase cost/);
    const post = page.getByRole('button', { name: 'Post Invoice', exact: true });

    await expect(post).toBeEnabled();
    await page.route('**/api/sales/invoices/preview', route => route.fulfill({
      status: 409, json: { error: 'Price unavailable' },
    }), { times: 1 });
    await rate.fill('899.99');
    await expect(page.getByText(/Could not confirm the invoice total/)).toBeVisible();
    await expect(post).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Post & New' })).toBeDisabled();
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(warning).toBeVisible();
    await rate.fill('900');
    await expect(post).toBeEnabled();
    await expect(warning).toBeHidden();
    await rate.fill('900.05');
    await expect(page.getByText(/Total:.*900\.05/)).toBeVisible();

    const posted = page.waitForResponse(res => res.url().endsWith('/api/sales/invoices') && res.request().method() === 'POST');

    await post.click();

    const response = await posted;
    const payload = response.request().postDataJSON() as Record<string, unknown>;

    expect(response.status(), await response.text()).toBe(201);
    expect(payload).toMatchObject({ expectedTotalMinor: '90005', lines: [{ productId: id, unitPriceMajor: '900.05' }] });

    if (mode === 'Cash') {
      expect(payload.inlineReceipt).toMatchObject({ amountMajor: '900.05' });
    } else {
      expect(payload).not.toHaveProperty('inlineReceipt');
    }

    guard.assertClean({ allowHttpStatuses: [409] });
  });
}
