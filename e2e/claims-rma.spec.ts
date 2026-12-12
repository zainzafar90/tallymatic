import { expect, test } from '@playwright/test';
import { assertE2eTenantInvariants, attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

function pktToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

test.describe('Warranty Claims, Quarantine Stock & Supplier RMA', () => {
  const suffix = `C${String(Date.now()).slice(-5)}`;
  const customerName = `E2E Warranty Customer ${suffix}`;
  const supplierName = `E2E Warranty Supplier ${suffix}`;
  const productName = `E2E Warranty Display ${suffix}`;
  let customerId = '';

  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);

    const today = pktToday();
    const khataRes = await request.get('/api/khata/overview?limit=1&slim=1');

    expect(khataRes.ok()).toBe(true);
    const khata = (await khataRes.json()) as { businessUnits: Array<{ id: string }> };
    const buId = khata.businessUnits[0]?.id ?? '';

    expect(buId).toBeTruthy();

    const supRes = await request.post('/api/masters/suppliers', {
      data: {
        accountNumber: `WSUP-${suffix}`,
        businessName: supplierName,
        termDays: 30,
        defaultSupplierWarrantyDays: 90,
      },
    });

    expect(supRes.status()).toBe(201);
    const supplierId = ((await supRes.json()) as { supplier: { id: string } }).supplier.id;

    const custRes = await request.post('/api/masters/customers', {
      data: { accountNumber: `WCUS-${suffix}`, businessName: customerName, phone: '03001112233', termDays: 30 },
    });

    expect(custRes.status()).toBe(201);
    customerId = ((await custRes.json()) as { customer: { id: string } }).customer.id;

    const prodRes = await request.post('/api/masters/products', {
      data: {
        code: `WPRD-${suffix}`,
        name: productName,
        productType: 'stock',
        defaultBusinessUnitId: buId,
        purchaseCostMajor: '2000',
        salePriceMajor: '3500',
        defaultSupplierWarrantyDays: 90,
        defaultCustomerWarrantyDays: 30,
      },
    });

    expect(prodRes.status()).toBe(201);
    const productId = ((await prodRes.json()) as { product: { id: string } }).product.id;

    const billRes = await request.post('/api/purchases/bills', {
      headers: { 'Idempotency-Key': `e2e-clm-vi-${suffix}` },
      data: {
        supplierId,
        billDate: today,
        lines: [{ productId, qty: 4, unitCostMajor: '2000', taxRatePct: 0, supplierWarrantyDays: 90 }],
      },
    });

    expect(billRes.status()).toBe(201);

    const invRes = await request.post('/api/sales/invoices', {
      headers: { 'Idempotency-Key': `e2e-clm-si-${suffix}` },
      data: {
        customerId,
        invoiceDate: today,
        lines: [{ productId, qty: 1, unitPriceMajor: '3500', discountPct: 10, taxRatePct: 0 }],
      },
    });

    expect(invRes.status()).toBe(201);
  });

  test('logs a customer warranty claim and settles Supplier RMA from Warranty & Claims board', async ({ page, request }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.goto(`/khata?party=${encodeURIComponent(customerId)}`);
    await expect(page.getByRole('heading', { name: 'Customer Ledger', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Log Claim' }).click();

    const dialog = page.getByRole('dialog');

    await expect(dialog.getByRole('combobox', { name: 'Invoice & Item' })).toHaveValue(new RegExp(productName));
    const amount = dialog.getByRole('spinbutton');

    await expect(amount).toHaveValue('3150.00');
    await amount.fill('3150.01');
    await dialog.getByRole('button', { name: 'Post Claim' }).click();
    await expect(amount).toBeFocused();
    await expect(amount).not.toHaveJSProperty('validationMessage', '');
    await amount.fill('3150.00');
    await dialog.getByRole('textbox', { name: 'Notes', exact: true }).fill('Keep original receipt');
    await dialog.getByRole('button', { name: 'Post Claim' }).click();
    await expect(page.getByText(/Logged warranty claim:/i)).toBeVisible({ timeout: 15_000 });

    await assertE2eTenantInvariants(request, 'e2e-claims-rma-open');
    await page.goto('/inventory/warranty');
    await expect(page.getByRole('heading', { name: 'Stock Warranty & Supplier Claims' })).toBeVisible();

    const claimCard = page.getByRole('group', { name: /^CLM-/ }).filter({ hasText: productName });

    await expect(claimCard).toContainText('Keep original receipt');
    await claimCard.getByRole('textbox', { name: 'Notes', exact: true }).fill('Replacement received');
    await claimCard.getByRole('button', { name: 'Supplier Replaced Stock' }).click();
    await expect(page.getByText(/Settled supplier claim:/i)).toBeVisible({ timeout: 15_000 });

    await expect(claimCard).toContainText('Keep original receipt');
    await expect(claimCard).toContainText('Replacement received');
    await expect(claimCard).toContainText('Supplier replacement');

    guard.assertClean();
    await assertE2eTenantInvariants(request, 'e2e-claims-rma-settled');
  });
});
