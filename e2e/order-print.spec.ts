import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('save a print default, preview an order, and download the matching dispatch, purchase and journal', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 8);

  await enableModulesForE2e(request);
  const post = async (path: string, data: object) => {
    const response = await request.post('/api/' + path, { data, headers: { 'Idempotency-Key': crypto.randomUUID() } });

    expect(response.status(), await response.text()).toBe(201);

    return response.json();
  };
  const { today } = await (await request.get('/api/purchases/overview')).json();
  const { supplier } = await post('masters/suppliers', { businessName: 'Supply ' + suffix });
  const { customer } = await post('masters/customers', { businessName: 'Dealer ' + suffix });
  const { product } = await post('masters/products', {
    code: 'PART-' + suffix, name: 'Display ' + suffix, salePriceMajor: '1800', purchaseCostMajor: '1000',
  });
  const stockLine = { productId: product.id, qty: 2, unitCostMajor: '1000' };
  const { purchaseOrder } = await post('purchases/orders', { supplierId: supplier.id, orderDate: today, lines: [stockLine] });

  await post('inventory/adjustments', { ...stockLine, date: today, direction: 'in' });
  const { order } = await post('sales/orders', {
    customerId: customer.id, docDate: today, lines: [{ productId: product.id, qty: 1, unitPriceMajor: '1800' }],
  });
  const { dispatch } = await post('sales/orders/' + order.id + '/dispatch', { docDate: today });
  const { preferences } = await (await request.get('/api/settings/smart')).json();
  const initial = preferences.salesOrderTemplate;
  const thermal = initial !== 'mini80mm';
  const paperLabel = thermal ? '80mm Thermal Roll' : 'A4 Vector PDF';
  const overrideLabel = thermal ? 'A4 Vector PDF' : '80mm Thermal Roll';
  const preview = async (number: string, path: string, override = false) => {
    const trigger = page.getByRole('button', { name: 'Print ' + number, exact: true });
    const response = page.waitForResponse(r => r.url().includes('/api/' + path + '/pdf'));

    await trigger.click();
    expect((await response).headers()['content-type']).toContain('application/pdf');
    const dialog = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Download PDF' }) });

    if (override) {
      await expect(dialog.getByRole('button', { name: paperLabel })).toHaveAttribute('aria-pressed', 'true');
      const newPdf = page.waitForResponse(r => r.url().endsWith('/pdf?template=' + initial));

      await dialog.getByRole('button', { name: overrideLabel }).click();
      expect((await newPdf).status()).toBe(200);
    }

    await expect(dialog.getByRole('button', { name: 'Open / Print PDF' })).toBeEnabled();
    const downloaded = page.waitForEvent('download');

    await dialog.getByRole('button', { name: 'Download PDF' }).click();
    expect((await downloaded).suggestedFilename()).toBe(number + '.pdf');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  };

  try {
    await page.goto('/settings?settingsTab=features');
    await page.getByLabel('Sales Order', { exact: true }).click();
    const saved = page.waitForResponse(r => r.url().endsWith('/api/settings/smart') && r.request().method() === 'PUT');

    await page.getByRole('option', { name: paperLabel, exact: true }).click();
    expect((await saved).status()).toBe(200);
    await page.goto('/sales/orders?q=' + suffix);
    await preview(order.docNumber, 'sales/orders/' + order.id, true);
    await page.setViewportSize({ width: 390, height: 844 });
    await preview(dispatch.docNumber, 'sales/dispatches/' + dispatch.id);
    await page.goto('/purchases/orders?q=' + suffix);
    await preview(purchaseOrder.poNumber, 'purchases/orders/' + purchaseOrder.id);
    const { journals } = await (await request.get('/api/accounting/journals')).json();
    const entry = journals[0];

    await page.goto('/accounts/journals');
    await page.getByRole('row').filter({ hasText: entry.voucherNo }).getByRole('button', { name: 'View', exact: true }).click();
    await preview(entry.voucherNo, 'accounting/journals/' + entry.id);
    guard.assertClean();
  } finally {
    await request.put('/api/settings/smart', { data: { preferences: { salesOrderTemplate: initial } } });
  }
});
