import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test.describe('Wave 3: Server-side sorting, filters, and Notes visibility', () => {
  const sfx = `W3${String(Date.now()).slice(-5)}`;
  const cheapCode = `CHEAP-${sfx}`;
  const priceyCode = `PRICEY-${sfx}`;
  const noteToken = `tauheed-cash-${sfx}`;

  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);

    const pLow = await request.post('/api/masters/products', {
      headers: { 'Idempotency-Key': `e2e-w3-p1-${sfx}` },
      data: { code: cheapCode, name: `W3 Cheap ${sfx}`, salePriceMajor: '150', purchaseCostMajor: '80' },
    });
    const pHigh = await request.post('/api/masters/products', {
      headers: { 'Idempotency-Key': `e2e-w3-p2-${sfx}` },
      data: { code: priceyCode, name: `W3 Pricey ${sfx}`, salePriceMajor: '9800', purchaseCostMajor: '5000' },
    });
    const cust = await request.post('/api/masters/customers', {
      headers: { 'Idempotency-Key': `e2e-w3-c-${sfx}` },
      data: { businessName: `W3 Buyer ${sfx}`, termDays: 15, creditLimitMajor: '500000' },
    });

    expect(pLow.status(), await pLow.text()).toBe(201);
    expect(pHigh.status(), await pHigh.text()).toBe(201);
    expect(cust.status(), await cust.text()).toBe(201);

    const pHighId = ((await pHigh.json()) as { product: { id: string } }).product.id;
    const custId = ((await cust.json()) as { customer: { id: string } }).customer.id;
    const today = new Date().toISOString().slice(0, 10);

    const adj = await request.post('/api/inventory/adjustments', {
      headers: { 'Idempotency-Key': `e2e-w3-adj-${sfx}` },
      data: { direction: 'in', date: today, productId: pHighId, qty: 10, unitCostMajor: '5000', reference: `SEED-${sfx}` },
    });

    expect(adj.status(), await adj.text()).toBe(201);

    const si = await request.post('/api/sales/invoices', {
      headers: { 'Idempotency-Key': `e2e-w3-si-${sfx}` },
      data: {
        customerId: custId,
        invoiceDate: today,
        notes: noteToken,
        lines: [{ productId: pHighId, qty: 1, taxRatePct: 0 }],
      },
    });

    expect(si.status(), await si.text()).toBe(201);
  });

  test('sorts Products by Sale Price via URL-backed SortableHeader', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inventory/products');
    await expect(page.getByRole('heading', { name: 'Products', exact: true })).toBeVisible();

    const search = page.getByPlaceholder(/Filter by name or code/i);

    await search.fill(sfx);
    await expect(page.locator('tbody tr')).toHaveCount(2);

    const priceHeader = page.getByRole('button', { name: /Sale Price/i });

    await priceHeader.click();
    await expect(page).toHaveURL(/sortBy=salePrice/);
    await expect(page).toHaveURL(/sortDir=desc/);
    await expect(page.locator('tbody tr').first()).toContainText(priceyCode);

    await priceHeader.click();
    await expect(page).toHaveURL(/sortBy=salePrice/);
    await expect(page).not.toHaveURL(/sortDir=desc/);
    await expect(page.locator('tbody tr').first()).toContainText(cheapCode);

    guard.assertClean();
  });

  test('searches and displays Notes in Sales Invoices and supports Purchases sorting', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/sales/invoices');

    const siSearch = page.getByPlaceholder(/Search invoice/i);

    await siSearch.fill(noteToken);
    await expect(page.locator('tbody tr').filter({ hasText: noteToken })).toHaveCount(1);

    await page.getByRole('button', { name: /^Total$/i }).click();
    await expect(page).toHaveURL(/sortBy=total/);

    await page.goto('/purchases/bills');
    await expect(page.getByPlaceholder(/Search bill #/i)).toBeVisible();
    await page.getByRole('button', { name: /Bill #/i }).click();
    await expect(page).toHaveURL(/sortBy=number/);

    guard.assertClean();
  });
});
