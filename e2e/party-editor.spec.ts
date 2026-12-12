import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('edit a Customer on first visit and remove their Price Tier before editing a Supplier', async ({ request, page }) => {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 10);
  const customerName = 'Customer ' + suffix;
  const supplierName = 'Supplier ' + suffix;
  const tier = 'Tier ' + suffix;

  await enableModulesForE2e(request);

  const list = await request.post('/api/inventory/price-lists', { data: { name: tier, isDefault: false, items: [] } });

  expect(list.status(), await list.text()).toBe(201);

  const { priceList } = (await list.json()) as { priceList: { id: string } };

  try {
    const buyer = await request.post('/api/masters/customers', {
      data: { businessName: customerName, priceListId: priceList.id, isTaxFiler: true },
    });
    const vendor = await request.post('/api/masters/suppliers', { data: { businessName: supplierName, isTaxFiler: true } });

    expect(buyer.status(), await buyer.text()).toBe(201);
    expect(vendor.status(), await vendor.text()).toBe(201);

    const { customer } = (await buyer.json()) as { customer: { id: string } };
    const { supplier } = (await vendor.json()) as { supplier: { id: string } };
    const dialog = page.getByRole('dialog');
    const name = dialog.locator('#master-name');
    const save = dialog.getByRole('button', { name: /^Save$/ });
    const edit = page.getByRole('row').filter({ hasText: suffix }).getByRole('button', { name: 'Edit' });
    const priceTier = dialog.getByLabel('Price Tier');
    const requested: URLSearchParams[] = [];

    page.on('request', (req) => {
      const url = new URL(req.url());

      if (url.pathname === '/api/masters') {
        requested.push(url.searchParams);
      }
    });

    await page.goto('/sales/customers');
    await page.getByPlaceholder(/Search customer name/).fill(suffix);
    await edit.click();
    await expect(name).toHaveValue(customerName);
    expect(requested.some((q) => q.get('customerId') === customer.id)).toBe(true);
    await expect(priceTier).toContainText(tier);
    await priceTier.click();
    await page.getByRole('option', { name: 'Use Organization default' }).click();
    await name.fill(customerName + ' Updated');
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: customerName + ' Updated' })).toBeVisible();
    await edit.click();
    await expect(name).toHaveValue(customerName + ' Updated');
    await expect(priceTier).toContainText('Use Organization default');
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    await page.goto('/purchases/suppliers');
    await page.getByPlaceholder(/Search supplier name/).fill(suffix);
    await edit.click();
    await expect(name).toHaveValue(supplierName);
    expect(requested.some((q) => q.get('supplierId') === supplier.id)).toBe(true);
    await name.fill(supplierName + ' Updated');
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: supplierName + ' Updated' })).toBeVisible();
    guard.assertClean();
  } finally {
    await request.patch('/api/inventory/price-lists/' + priceList.id, { data: { status: 'inactive' } });
  }
});
