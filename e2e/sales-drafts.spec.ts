import { expect, test, type Page } from '@playwright/test';
import { assertE2eTenantInvariants, attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

async function openDrafts(page: Page, label: string) {
  await page.getByRole('button', { name: label, exact: true }).click();

  const panel = page.getByRole('dialog', { name: label, exact: true });

  await expect(panel.getByRole('heading', { name: label, exact: true })).toBeVisible();

  return panel;
}

test('Sales Invoice and Receipt drafts resume from the server and templates exclude payments', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const customerName = 'Counter buyer ' + suffix;
  const productName = 'Cable ' + suffix;
  const draftName = 'Friday ' + suffix;
  const templateName = 'Bundle ' + suffix;
  const receiptName = 'Collection ' + suffix;
  const posts: string[] = [];

  page.on('request', req => {
    if (req.method() === 'POST' && /sales\/(invoices|tranches)$/.test(req.url())) {
      posts.push(req.url());
    }
  });

  await enableModulesForE2e(request);
  const customer = await request.post('/api/masters/customers', { data: { businessName: customerName, termDays: 10 } });
  const product = await request.post('/api/masters/products', {
    data: { code: 'CB' + suffix, name: productName, salePriceMajor: '22.05', purchaseCostMajor: '5' },
  });

  expect(customer.status(), await customer.text()).toBe(201);
  expect(product.status(), await product.text()).toBe(201);
  const { customer: { id: customerId } } = await customer.json() as { customer: { id: string } };
  const { product: { id: productId } } = await product.json() as { product: { id: string } };
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
  const stock = await request.post('/api/inventory/adjustments', {
    data: { productId, direction: 'in', qty: 4, date, unitCostMajor: '5' },
  });

  expect(stock.status(), await stock.text()).toBe(201);
  await page.goto('/sales/invoices/new');
  await page.getByLabel(/^Customer$/).first().fill(suffix);
  await page.getByRole('option', { name: new RegExp(customerName) }).click();
  await page.getByRole('radio', { name: 'Cash', exact: true }).click();
  await page.getByLabel(/^Product/).first().fill(suffix);
  await page.getByRole('option', { name: new RegExp(productName) }).click();
  await page.getByPlaceholder('Auto', { exact: true }).fill('22.07');
  const title = 'Drafts & templates';
  const panel = await openDrafts(page, title);

  await panel.getByLabel('Name for saved work').fill(draftName);
  await panel.getByLabel('Name for saved work').press('Control+Enter');
  await panel.getByRole('button', { name: 'Save draft' }).click();
  await expect(panel).toHaveCount(0);
  await openDrafts(page, title);
  await panel.getByLabel('Name for saved work').fill(templateName);
  await panel.getByRole('button', { name: 'Save as template' }).click();
  await expect(panel).toHaveCount(0);
  await page.reload();
  await openDrafts(page, title);
  await panel.getByRole('listitem').filter({ hasText: templateName }).getByText('Use template').click();
  await panel.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('radio', { name: 'Credit', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByPlaceholder('Auto', { exact: true })).toHaveValue('22.07');
  await openDrafts(page, title);
  await panel.getByRole('listitem').filter({ hasText: draftName }).getByText('Resume').click();
  await panel.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('radio', { name: 'Cash', exact: true })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('radio', { name: 'Credit', exact: true }).click();
  await openDrafts(page, title);
  await panel.getByRole('button', { name: 'Update draft' }).click();
  await expect(panel).toHaveCount(0);
  expect(posts).toHaveLength(0);
  const posted = page.waitForResponse(res => res.url().endsWith('/api/sales/invoices') && res.request().method() === 'POST');

  await page.getByRole('button', { name: 'Post Invoice', exact: true }).click();
  const result = await posted;

  expect(result.status(), await result.text()).toBe(201);
  expect(result.request().postDataJSON()).toMatchObject({ draft: { revision: 2 }, expectedTotalMinor: '2207' });
  const { invoiceId } = await result.json() as { invoiceId: string };

  await page.goto('/sales/receipts/new?customerId=' + customerId + '&invoiceId=' + invoiceId);
  const drawer = page.getByRole('dialog', { name: 'Receive Payment' });

  await expect(drawer.getByLabel('Amount', { exact: true })).toHaveValue('22.07');
  const receipts = await openDrafts(page, 'Receipt drafts');

  await receipts.getByLabel('Name for saved work').fill(receiptName);
  await receipts.getByRole('button', { name: 'Save draft' }).click();
  await expect(receipts).toHaveCount(0);
  await page.goto('/sales/receipts/new');
  await openDrafts(page, 'Receipt drafts');
  await receipts.getByRole('listitem').filter({ hasText: receiptName }).getByText('Resume').click();
  await receipts.getByRole('button', { name: 'Confirm' }).click();
  await expect(drawer.getByLabel('Amount', { exact: true })).toHaveValue('22.07');
  expect(posts).toHaveLength(1);
  const paid = page.waitForResponse(res => res.url().endsWith('/api/sales/tranches') && res.request().method() === 'POST');

  await drawer.getByRole('button', { name: 'Receive Payment' }).click();
  const payment = await paid;

  expect(payment.status(), await payment.text()).toBe(201);
  expect(payment.request().postDataJSON()).toMatchObject({
    draft: { revision: 1 }, amountMajor: '22.07', invoiceAllocations: [{ invoiceId, amountMajor: '22.07' }],
  });
  expect(posts).toHaveLength(2);
  await assertE2eTenantInvariants(request, 'sales-drafts');
  guard.assertClean();
});
