import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test.describe('Wave 4B: Dealer Price Tiers across Admin, Sales Invoice, and POS', () => {
  const sfx = `P4${String(Date.now()).slice(-5)}`;
  const prodCode = `DLR-${sfx}`;
  const prodName = `Dealer Screen ${sfx}`;
  const tierName = `Dealer Tier ${sfx}`;
  const renamedTier = `Dealer VIP ${sfx}`;
  let createdTierId = '';

  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);

    const pRes = await request.post('/api/masters/products', {
      headers: { 'Idempotency-Key': `e2e-w4b-prod-${sfx}` },
      data: { code: prodCode, name: prodName, salePriceMajor: '1200', purchaseCostMajor: '700' },
    });

    expect(pRes.status(), await pRes.text()).toBe(201);
    const prodId = ((await pRes.json()) as { product: { id: string } }).product.id;

    const adjRes = await request.post('/api/inventory/adjustments', {
      headers: { 'Idempotency-Key': `e2e-w4b-adj-${sfx}` },
      data: {
        productId: prodId,
        direction: 'in',
        qty: 20,
        unitCostMajor: '700',
        date: new Date().toISOString().slice(0, 10),
        reference: `E2E-${sfx}`,
      },
    });

    expect(adjRes.status(), await adjRes.text()).toBe(201);
  });

  test.afterAll(async ({ request }) => {
    if (createdTierId) {
      await request.patch(`/api/inventory/price-lists/${createdTierId}`, {
        data: { status: 'inactive' },
      });
    }
  });

  test('manages price list rename/delete-rate, applies on-the-spot tier on Sales Invoice and Walk-In POS', async ({ page, request }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inventory/price-lists');
    await expect(page.getByRole('heading', { name: /Wholesale Price Lists/i })).toBeVisible();

    await page.getByLabel(/^Name$/i).fill(tierName);
    await page.getByRole('button', { name: /Create Price List/i }).click();
    await expect(page.getByRole('heading', { name: tierName, exact: true })).toBeVisible();

    const listRes = await request.get('/api/inventory/price-lists');
    const listBody = (await listRes.json()) as { priceLists: Array<{ id: string; name: string }> };

    createdTierId = listBody.priceLists.find((p) => p.name === tierName)?.id ?? '';
    expect(createdTierId).toBeTruthy();

    await page.getByRole('button', { name: /^Rename$/i }).click();
    await page.getByLabel(/^Name$/i).nth(1).fill(renamedTier);
    await page.getByRole('button', { name: /^Save$/i }).click();
    await expect(page.getByRole('heading', { name: renamedTier, exact: true })).toBeVisible();

    await page.getByPlaceholder(/Filter products by name or code/i).fill(prodCode);
    const prodRow = page.locator('tbody tr', { hasText: prodCode });

    await expect(prodRow).toBeVisible();
    await prodRow.locator('input[type="number"]').fill('850');
    await page.getByRole('button', { name: /Save Rates/i }).click();
    await expect(prodRow.getByRole('button', { name: new RegExp(`Remove custom rate for ${prodName}`, 'i') })).toBeVisible();

    await prodRow.getByRole('button', { name: new RegExp(`Remove custom rate for ${prodName}`, 'i') }).click();
    await expect(prodRow.locator('input[type="number"]')).toHaveValue('');

    await prodRow.locator('input[type="number"]').fill('850');
    await page.getByRole('button', { name: /Save Rates/i }).click();
    await expect(prodRow.getByRole('button', { name: new RegExp(`Remove custom rate for ${prodName}`, 'i') })).toBeVisible();

    await page.goto('/pos');
    await expect(page.getByPlaceholder(/Scan barcode or search stocked items/i)).toBeVisible();
    await page.getByPlaceholder(/Scan barcode or search stocked items/i).fill(prodCode);
    await page.getByRole('button', { name: new RegExp(prodName, 'i') }).first().click();

    const cartPanel = page.locator('[data-pos-cart-layout="workstation"]');

    await expect(cartPanel.getByText(/1,200\.00/).first()).toBeVisible();
    await cartPanel.getByLabel(/Price Tier/i).click();
    await page.getByRole('option', { name: renamedTier }).click();
    await expect(cartPanel.getByText(/850\.00/).first()).toBeVisible();

    await page.goto('/sales/invoices/new');
    await expect(page.getByLabel(/Price Tier/i)).toBeVisible();
    await page.getByLabel(/Price Tier/i).click();
    await page.getByRole('option', { name: renamedTier }).click();
    await expect(page.getByLabel(/Price Tier/i)).toContainText(renamedTier);

    await page.goto('/sales/customers');
    await page.getByRole('button', { name: /New Customer/i }).first().click();

    const custDialog = page.getByRole('dialog');

    await expect(custDialog.getByLabel(/Price Tier/i)).toBeVisible();
    await custDialog.getByLabel(/Price Tier/i).click();
    await page.getByRole('option', { name: renamedTier }).click();
    await expect(custDialog.getByLabel(/Price Tier/i)).toContainText(renamedTier);

    guard.assertClean();
  });
});
