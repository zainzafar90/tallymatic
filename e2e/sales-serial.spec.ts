import { expect, test } from '@playwright/test';
import { assertE2eTenantInvariants, attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('Invoice, Customer Ledger and Direct Swap distinguish Stock Lots by serial', async ({ page, request }, info) => {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
  const sold = 'S-2-' + suffix;
  const spare = 'S-1-' + suffix;
  const buyer = 'Buyer ' + suffix;
  const code = 'Screen' + suffix;

  async function post<T>(path: string, data: object) {
    const res = await request.post('/api/' + path, { data, headers: { 'Idempotency-Key': crypto.randomUUID() } });

    expect(res.status(), await res.text()).toBe(201);

    return await res.json() as T;
  }

  await enableModulesForE2e(request);

  const { customer } = await post<{ customer: { id: string } }>('masters/customers', { businessName: buyer, termDays: 30 });
  const { supplier } = await post<{ supplier: { id: string } }>('masters/suppliers', { businessName: 'Stock ' + suffix });
  const { product } = await post<{ product: { id: string } }>('masters/products', {
    code, name: 'Screen ' + suffix, salePriceMajor: '500', purchaseCostMajor: '110', defaultCustomerWarrantyDays: 30,
  });

  await post('purchases/bills', {
    supplierId: supplier.id, billDate: date,
    lines: [spare, sold].map((serialNumber, i) => ({
      productId: product.id, serialNumber, lotCode: 'Tray-' + i, qty: 1, unitCostMajor: '110', supplierWarrantyDays: 90,
    })),
  });

  await page.goto('/sales/invoices/new');
  await page.getByLabel(/^Customer$/).first().fill(buyer);
  await page.getByRole('option', { name: new RegExp(buyer) }).click();
  await page.getByRole('radio', { name: 'Credit', exact: true }).click();
  await page.getByLabel(/^Product/).first().fill(code);
  await page.getByRole('option', { name: new RegExp(code) }).click();
  await page.getByRole('button', { name: 'Batch & Division', exact: true }).click();
  await page.getByLabel('Batch or lot line 1').click();
  const chosen = page.getByRole('option', { name: new RegExp(sold) });

  await expect(chosen).toHaveText('Tray-1 · ' + sold + ' (1)');
  await chosen.click();
  const posted = page.waitForResponse(res => res.url().endsWith('/api/sales/invoices') && res.request().method() === 'POST');

  await page.getByRole('button', { name: 'Post Invoice', exact: true }).click();
  const result = await posted;

  expect(result.status(), await result.text()).toBe(201);
  await page.goto('/khata?party=' + customer.id);
  await page.getByRole('button', { name: 'Monthly Ledger' }).click();
  const ledger = page.getByRole('dialog').filter({ hasText: 'Brought Forward' });
  const row = ledger.getByRole('listitem').filter({ hasText: sold });

  await row.getByRole('button', { name: 'Return or claim' }).click();
  const drawer = page.getByRole('dialog', { name: /Quick Return/ });

  await expect(drawer).toContainText(sold);
  const quantity = drawer.getByRole('spinbutton', { name: 'Qty' });

  await expect(quantity).toHaveValue('1');
  await expect(quantity).not.toBeEditable();
  await drawer.getByRole('button', { name: /Warranty Claim \(Defective\)/ }).click();
  await drawer.getByRole('button', { name: 'Partial Allowance' }).click();
  await expect(quantity).not.toBeEditable();
  const amount = drawer.getByLabel('Allowance Amount');

  await amount.fill('500.01');
  await expect(amount).not.toHaveJSProperty('validationMessage', '');
  await amount.fill('10');
  await expect(amount).toHaveJSProperty('validationMessage', '');
  await drawer.getByRole('button', { name: '1-for-1 Swap' }).click();
  await drawer.getByLabel('Replacement Stock Lot').click();
  await page.getByRole('option', { name: new RegExp(spare) }).click();
  await expect(drawer.getByLabel('Replacement Stock Lot')).toContainText(spare);
  const claimed = page.waitForResponse(res => res.url().endsWith('/api/claims') && res.request().method() === 'POST');

  await drawer.getByRole('button', { name: 'Post Warranty Claim' }).click();
  const response = await claimed;

  expect(response.status(), await response.text()).toBe(201);
  const { claimNumber } = await response.json() as { claimNumber: string };

  for (const serial of [sold, spare]) {
    await page.goto('/inventory/warranty?cq=' + serial);
    const card = page.getByRole('group', { name: claimNumber });

    await expect(card).toContainText('Original sale · Tray-1 · ' + sold);
    await expect(card).toContainText('Issued to Customer · Tray-0 · ' + spare + ' × 1');
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('dispatch-swap-' + (serial === sold ? 'wide' : 'narrow') + '.png') });
    await page.setViewportSize({ width: 375, height: 860 });
  }

  await assertE2eTenantInvariants(request, 'serial-readback');
  guard.assertClean();
});
