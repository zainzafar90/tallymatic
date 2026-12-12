import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

for (const sample of [
  { currencyCode: 'JPY', unitCostMajor: '100', exchangeRate: '2', display: 'JPY 100', preview: '200.00', totalMinor: '20000' },
  { currencyCode: 'KWD', unitCostMajor: '1.235', exchangeRate: '900', display: 'KWD 1.235', preview: '1,111.50', totalMinor: '111150' },
]) {
  test(`convert a ${sample.currencyCode} Purchase Order to a Supplier Bill in the original currency`, async ({ page, request }) => {
    const guard = attachBrowserErrorGuards(page);
    const suffix = crypto.randomUUID().slice(0, 8);

    await enableModulesForE2e(request);
    const supplier = await request.post('/api/masters/suppliers', { data: { businessName: 'Import ' + suffix } });
    const product = await request.post('/api/masters/products', {
      data: { code: 'IMPORT-' + suffix, name: 'Filter ' + suffix, salePriceMajor: '1600', purchaseCostMajor: '1200' },
    });
    const { supplier: { id: supplierId } } = await supplier.json();
    const { product: { id: productId } } = await product.json();
    const { today } = await (await request.get('/api/purchases/overview')).json();
    const { currencyCode, unitCostMajor, exchangeRate, display, preview, totalMinor } = sample;
    const order = await request.post('/api/purchases/orders', {
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      data: { supplierId, orderDate: today, currencyCode, exchangeRate, lines: [{ productId, qty: 1, unitCostMajor }] },
    });

    expect(order.status(), await order.text()).toBe(201);
    await page.goto('/purchases/orders?q=' + suffix);
    const row = page.getByRole('row').filter({ hasText: suffix });

    await expect(row.getByRole('cell', { name: display, exact: true })).toBeVisible();
    await row.getByRole('button', { name: 'Convert to Bill' }).click();
    await expect(page.getByLabel('Unit Cost', { exact: true })).toHaveValue(unitCostMajor);
    await expect(page.getByText('Bill Total: ' + display, { exact: true })).toBeVisible();
    await expect(page.getByText('≈ PKR ' + preview, { exact: true })).toBeVisible();
    await page.getByRole('radio', { name: 'Cash', exact: true }).click();
    await page.getByRole('button', { name: 'Pay Full' }).click();
    await expect(page.getByLabel('Amount Paid Now')).toHaveValue(unitCostMajor);
    await page.getByRole('radio', { name: 'Credit', exact: true }).click();
    const posted = page.waitForResponse(r => r.url().endsWith('/api/purchases/bills') && r.request().method() === 'POST');

    await page.getByRole('button', { name: 'Post Bill', exact: true }).click();
    const response = await posted;

    expect(response.status(), await response.text()).toBe(201);
    expect(await response.json()).toMatchObject({ bill: { totalMinor } });
    guard.assertClean();
  });
}
