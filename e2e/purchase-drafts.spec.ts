import { expect, test } from '@playwright/test';
import { assertE2eTenantInvariants, attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';
import { purchaseDraft } from './purchase-draft-controls.js';

test('resume a Supplier Bill and Payment after reload and reuse a template without serials', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const supplierName = 'Mobile Supply ' + suffix;
  const productName = 'Handset ' + suffix;
  const billName = 'Invoice ' + suffix;
  const templateName = 'Phone ' + suffix;
  const paymentName = 'Supplier payment ' + suffix;
  const title = 'Drafts & templates';
  const serial = page.getByLabel('Serial number (one unit)');
  const posts: string[] = [];

  page.on('request', req => {
    if (req.method() === 'POST' && /purchases\/(bills|payments)$/.test(req.url())) {
      posts.push(req.url());
    }
  });
  await enableModulesForE2e(request);
  const supplier = await request.post('/api/masters/suppliers', { data: { businessName: supplierName } });
  const product = await request.post('/api/masters/products', {
    data: { code: 'HAND-' + suffix, name: productName, salePriceMajor: '160', purchaseCostMajor: '120.75', trackSerials: true },
  });

  expect(supplier.status(), await supplier.text()).toBe(201);
  expect(product.status(), await product.text()).toBe(201);
  await page.goto('/purchases/bills/new');
  await page.getByRole('combobox', { name: 'Supplier', exact: true }).fill(suffix);
  await page.getByRole('option', { name: new RegExp(supplierName) }).click();
  await page.getByRole('combobox', { name: 'Product', exact: true }).fill(suffix);
  await page.getByRole('option', { name: new RegExp(productName) }).click();
  await serial.fill('SN-' + suffix);
  await purchaseDraft(page, title, billName, 'Save draft');
  await purchaseDraft(page, title, templateName, 'Save as template');
  await page.reload();
  await purchaseDraft(page, title, templateName, 'Use template');
  await expect(serial).toHaveValue('');
  await purchaseDraft(page, title, billName, 'Resume');
  await expect(serial).toHaveValue('SN-' + suffix);
  expect(posts).toHaveLength(0);
  const posted = page.waitForResponse(res => res.url().endsWith('/api/purchases/bills'));

  await page.getByRole('button', { name: 'Post Bill', exact: true }).click();
  const result = await posted;

  expect(result.status(), await result.text()).toBe(201);
  expect(result.request().postDataJSON()).toMatchObject({ draft: { revision: 1 }, lines: [{ serialNumber: 'SN-' + suffix }] });

  await page.goto('/purchases/payments');
  const pay = page.getByRole('button', { name: 'Pay Supplier', exact: true });
  const drawer = page.getByRole('dialog', { name: 'Pay Supplier', exact: true });

  await pay.click();
  await drawer.getByRole('combobox', { name: 'Supplier', exact: true }).fill(suffix);
  await page.getByRole('option', { name: new RegExp(supplierName) }).click();
  await drawer.locator('#vp-cash').fill('10.09');
  await purchaseDraft(page, 'Drafts', paymentName, 'Save draft');
  await page.reload();
  await pay.click();
  await purchaseDraft(page, 'Drafts', paymentName, 'Resume');
  await expect(drawer.locator('#vp-cash')).toHaveValue('10.09');
  expect(posts).toHaveLength(1);
  const paid = page.waitForResponse(res => res.url().endsWith('/api/purchases/payments'));

  await drawer.getByRole('button', { name: 'Post Payment' }).click();
  const payment = await paid;

  expect(payment.status(), await payment.text()).toBe(201);
  expect(payment.request().postDataJSON()).toMatchObject({ draft: { revision: 1 }, amountMajor: '10.09' });
  expect(posts).toHaveLength(2);
  await assertE2eTenantInvariants(request, 'purchase-drafts');
  guard.assertClean();
});
