import { purchaseDraft } from './purchase-draft-controls.js';
import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('receive part of a Purchase Order and bill only received stock', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const supplierName = 'North Supply ' + suffix;
  const productName = 'Water filter ' + suffix;

  await enableModulesForE2e(request);
  const supplier = await request.post('/api/masters/suppliers', { data: { businessName: supplierName } });
  const product = await request.post('/api/masters/products', {
    data: { code: 'FILTER-' + suffix, name: productName, salePriceMajor: '1600', purchaseCostMajor: '1200' },
  });

  expect(supplier.status(), await supplier.text()).toBe(201);
  expect(product.status(), await product.text()).toBe(201);
  await page.goto('/purchases/orders?q=' + suffix);
  await page.getByRole('button', { name: 'New Purchase Order', exact: true }).click();
  const dialog = page.getByRole('dialog');

  await dialog.getByRole('combobox', { name: 'Supplier' }).fill(suffix);
  await page.getByRole('option', { name: new RegExp(supplierName) }).click();
  await dialog.getByRole('combobox', { name: 'PO Product 1' }).fill(suffix);
  await page.getByRole('option', { name: new RegExp(productName) }).click();
  await dialog.getByRole('spinbutton').fill('10');
  await dialog.getByRole('button', { name: 'Create Purchase Order' }).click();
  const row = page.getByRole('row').filter({ hasText: supplierName });

  await expect(row).toContainText('10 / 0 / 0');
  await row.getByRole('button', { name: 'Receive goods' }).click();
  await dialog.getByLabel('Receive qty').fill('6');
  await expect(dialog).toContainText('PKR 7,200.00');
  await purchaseDraft(page, 'Drafts', 'Goods ' + suffix, 'Save draft');
  await page.reload();
  await expect(row).toContainText('10 / 0 / 0');
  await row.getByRole('button', { name: 'Receive goods' }).click();
  await purchaseDraft(page, 'Drafts', 'Goods ' + suffix, 'Resume');
  await expect(dialog.getByLabel('Receive qty')).toHaveValue('6');
  await dialog.getByRole('button', { name: 'Post receipt' }).click();
  await expect(dialog).toContainText('Pending delivery · 4');
  await expect(dialog).toContainText('Received, unbilled · 6');
  await dialog.getByRole('button', { name: 'Bill received goods' }).click();
  const quantity = dialog.getByLabel('Bill qty');

  await expect(quantity).toHaveValue('6');
  await quantity.fill('7');
  await expect(dialog.getByRole('button', { name: 'Post Bill' })).toBeDisabled();
  await quantity.fill('4');
  await expect(dialog).toContainText('PKR 4,800.00');
  await purchaseDraft(page, 'Drafts & templates', 'Linked ' + suffix, 'Save draft');
  await quantity.fill('1');
  await purchaseDraft(page, 'Drafts & templates', 'Linked ' + suffix, 'Resume');
  await expect(quantity).toHaveValue('4');
  const posting = page.waitForResponse(r => r.url().endsWith('/api/purchases/bills') && r.request().method() === 'POST');

  await quantity.press('Control+Enter');
  const result = await posting;

  expect(result.status(), await result.text()).toBe(201);
  expect(await result.json()).toMatchObject({ bill: { lotsCreated: 0, totalMinor: '480000' } });
  await expect(dialog).toContainText('Received, unbilled · 2');
  await expect(dialog.getByRole('button', { name: 'Void receipt' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(row).toContainText('10 / 6 / 4');
  await expect(row.getByRole('button', { name: 'Convert to Bill' })).toHaveCount(0);
  await row.getByRole('button', { name: 'Goods receipts' }).click();
  await expect(dialog).toContainText('Pending delivery · 4');
  await expect(dialog).toContainText('Received, unbilled · 2');
  await expect(dialog).toContainText('Received 6 · Billed 4');
  await expect(dialog).toContainText('VI-');
  await dialog.getByRole('button', { name: 'PDF', exact: true }).hover();
  await page.screenshot({ animations: 'disabled', path: test.info().outputPath('received-goods.png') });
  const pdf = page.waitForResponse(r => r.url().includes('/goods-receipts/') && r.url().endsWith('/pdf'));

  await dialog.getByRole('button', { name: 'PDF', exact: true }).click();
  expect((await pdf).headers()['content-type']).toContain('application/pdf');
  guard.assertClean();
});
