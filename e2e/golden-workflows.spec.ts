import { expect, test, type Page } from '@playwright/test';
import { assertE2eTenantInvariants, attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

async function pickComboboxOption(page: Page, label: RegExp | string, optionText: RegExp | string, query?: string) {
  const input = page.getByLabel(label).first();

  await input.click();

  if (query !== undefined && query.length > 0) {
    await input.fill(query);
  }

  const opt = page.getByRole('option', { name: optionText }).first();

  await expect(opt).toBeVisible();
  await opt.click();
  await expect(input).toHaveAttribute('aria-expanded', 'false');
}

async function pickListboxOption(page: Page, label: RegExp | string, optionText: RegExp | string) {
  const trigger = page.getByLabel(label).first();

  await trigger.click();
  const opt = page.getByRole('option', { name: optionText }).first();

  await expect(opt).toBeVisible();
  await opt.click();
}

test.describe('TezAccount Golden Browser Workflows + Deterministic DB Invariants', () => {
  const runSuffix = 'E2E01';
  const usdSupplierName = 'E2E ShenZhen Export';

  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);
  });

  test('1. Sales Invoice: Cash | Credit toggle & Credit invoice posting', async ({ page, request }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.goto('/sales/invoices/new');
    await expect(page.getByRole('radio', { name: /^Cash$/ })).toBeVisible();
    await expect(page.getByRole('radio', { name: /^Credit$/ })).toBeVisible();

    await pickComboboxOption(page, /^Customer$/i, /Bismillah|Bilal|Khan|Mobile|Tech|Traders/i, '');
    await page.getByRole('radio', { name: /^Credit$/ }).click();
    await expect(page.getByRole('radio', { name: /^Credit$/ })).toHaveAttribute('aria-checked', 'true');

    await pickComboboxOption(page, /^Product/i, /.+/, '');
    const postBtn = page.getByRole('button', { name: /Post Invoice|Save & Post/i }).first();

    await expect(postBtn).toBeEnabled();
    await postBtn.click();
    await expect(page.getByText(/SI-/).first()).toBeVisible({ timeout: 15_000 });

    guard.assertClean();
    await assertE2eTenantInvariants(request, 'e2e-1-sales-invoice');
  });

  test('2. POS Counter: Cash | Credit toggle, walk-in block, Paid Now preservation, Credit checkout', async ({ page, request }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.goto('/pos');
    await expect(page.getByRole('radio', { name: /^Cash$/ })).toBeVisible();
    await expect(page.getByRole('radio', { name: /^Credit$/ })).toBeVisible();

    const firstProdCard = page.locator('[data-pos-product-id]').first();

    await expect(firstProdCard).toBeVisible();
    await firstProdCard.click();

    await page.getByRole('radio', { name: /^Credit$/ }).click();
    await expect(page.getByText(/Select a named customer above to post a Credit sale/i)).toBeVisible();

    await pickComboboxOption(page, /^Customer$/i, /Bismillah|Bilal|Khan|Mobile|Tech|Traders/i, '');
    const paidNowInput = page.getByLabel(/Paid Now/i);

    await expect(paidNowInput).toBeVisible();
    await paidNowInput.fill('100');
    await expect(paidNowInput).toHaveValue('100');

    /* Re-selecting a named customer while in Credit mode preserves Paid Now */
    await pickComboboxOption(page, /^Customer$/i, /Bismillah|Bilal|Khan|Mobile|Tech|Traders/i, '');
    await expect(paidNowInput).toHaveValue('100');

    await page.getByRole('button', { name: /Post Credit Sale/i }).click();
    await expect(page.getByText(/On Credit/i).first()).toBeVisible({ timeout: 15_000 });

    guard.assertClean();
    await assertE2eTenantInvariants(request, 'e2e-2-pos-credit');
  });

  test('3. Supplier Bill: Cash | Credit toggle, foreign USD blank cost guard, and WDV Fixed Asset input', async ({ page, request }) => {
    const guard = attachBrowserErrorGuards(page);

    const supRes = await request.post('/api/masters/suppliers', {
      data: {
        accountNumber: `USDSUP-${runSuffix}`,
        businessName: usdSupplierName,
        termDays: 30,
      },
    });

    expect(supRes.status()).toBe(201);

    await page.goto('/purchases/bills/new');
    await expect(page.getByRole('radio', { name: /^Cash$/ })).toBeVisible();
    await expect(page.getByRole('radio', { name: /^Credit$/ })).toBeVisible();

    /* Empty Combobox Tab guard: focus-open AND chevron-open + Tab do NOT auto-select option 0 */
    const supInput = page.getByLabel(/^Supplier$/i).first();

    await supInput.click();
    await page.keyboard.press('Tab');
    await expect(supInput).toHaveValue('');

    const supChevron = supInput.locator('..').getByRole('button', { name: /Toggle options/i });

    await supChevron.click();
    await expect(supInput).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Tab');
    await expect(supInput).toHaveValue('');

    /* Switching PKR->USD clears BOTH product unitCost and expense amount; re-selecting USD keeps exchange rate */
    await pickComboboxOption(page, /^Product$/i, /.+/, '');
    const unitCostInput = page.getByLabel(/^Unit Cost$/i).first();

    await expect(unitCostInput).not.toHaveValue('');
    await page.getByRole('button', { name: /Add Expense/i }).click();
    const expAmtInput = page.getByLabel(/^Amount$/i).last();

    await expAmtInput.fill('5000');
    await pickComboboxOption(page, /^Bill Currency$/i, /USD · US Dollar/i, 'USD');
    await expect(unitCostInput).toHaveValue('');
    await expect(expAmtInput).toHaveValue('');

    await pickComboboxOption(page, /^Supplier$/i, new RegExp(usdSupplierName), usdSupplierName);
    const rateInput = page.getByLabel(/Exchange Rate \(1 USD = PKR\)/i);

    await rateInput.fill('280');
    await pickComboboxOption(page, /^Bill Currency$/i, /USD · US Dollar/i, 'USD');
    await expect(rateInput).toHaveValue('280');
    await unitCostInput.fill('25');

    await pickListboxOption(page, /^Line Type$/i, /^Fixed Asset$/i);
    await page.getByLabel(/^Description$/i).last().fill(`E2E Server ${runSuffix}`);
    await page.getByLabel(/^Amount$/i).last().fill('50');
    await page.getByLabel(/^Asset Code$/i).fill(`FA-E2E-${runSuffix}`);
    await pickListboxOption(page, /^Method$/i, /Written-Down \(WDV\)/i);

    const wdvInput = page.getByLabel(/WDV % \/ yr/i);

    await expect(wdvInput).toBeVisible();
    await wdvInput.fill('25');

    await page.getByRole('button', { name: /Post Bill|Save & Post/i }).first().click();
    await expect(page.getByText(/VI-/).first()).toBeVisible({ timeout: 15_000 });

    guard.assertClean();
    await assertE2eTenantInvariants(request, 'e2e-3-usd-bill-wdv-asset');
  });

  test('4. Supplier Payment: Supplier-list Pay initializes USD currency/balance and posts cleanly', async ({ page, request }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.goto('/purchases/suppliers');
    const searchInput = page.getByPlaceholder(/Search/i).first();

    await searchInput.fill(usdSupplierName);
    const payBtn = page.getByRole('button', { name: /^Pay$/i }).first();

    await expect(payBtn).toBeVisible();
    await payBtn.click();

    await expect(page.getByLabel(/Payment Currency/i)).toHaveValue(/USD/);
    await expect(page.locator('#vp-cash')).toHaveValue('75');

    await page.getByLabel(/Exchange Rate \(1 USD = PKR\)/i).fill('281');
    await pickListboxOption(page, /Pay From/i, /.+/);
    await page.getByRole('button', { name: /Post Payment/i }).click();
    await expect(page.getByText(/VP-/).first()).toBeVisible({ timeout: 15_000 });

    guard.assertClean();
    await assertE2eTenantInvariants(request, 'e2e-4-supplier-payment-usd');
  });

  test('5. FX Month-End Reval (no future override) & Landed Cost shipment filter guard', async ({ page, request }) => {
    const guard = attachBrowserErrorGuards(page);
    const fxRateRes = await request.post('/api/fx/rates', {
      data: { currencyCode: 'USD', effectiveDate: '2026-12-31', rateToBase: '310.00', source: 'manual' },
    });

    expect(fxRateRes.status()).toBe(201);
    const ovRes = await request.get('/api/purchases/overview?limit=5');
    const ov = (await ovRes.json()) as { suppliers: Array<{ id: string; status: string }>; products: Array<{ id: string }> };
    const supplier = ov.suppliers.find(item => item.status === 'active');

    expect(supplier).toBeDefined();
    const openUsdRes = await request.post('/api/purchases/bills', {
      headers: { 'Idempotency-Key': 'e2e-fx-open-usd-bill' },
      data: {
        supplierId: supplier?.id,
        billDate: '2026-06-01',
        currencyCode: 'USD',
        exchangeRate: '280',
        lines: [{ productId: ov.products[0]?.id, qty: 1, unitCostMajor: '10', taxRatePct: 0 }],
      },
    });

    expect(openUsdRes.status(), await openUsdRes.text()).toBe(201);

    await page.goto('/accounts/currencies');
    await page.getByRole('button', { name: /Month-End Auto Reval/i }).click();
    await expect(page.getByRole('button', { name: /Revaluation Date/i })).toBeVisible();

    const rateOverrideInputs = page.getByLabel(/Closing Rate Override/i);

    await expect(rateOverrideInputs.first()).toBeVisible();
    await expect(rateOverrideInputs.first()).toHaveValue('');

    await page.getByRole('button', { name: /^Cancel$/i }).click();

    await page.goto('/inventory/manufacturing');
    await page.getByRole('button', { name: /Add Import Cost|Landed Cost/i }).first().click();
    await page.getByLabel(/Shipment Ref/i).fill('NON-EXISTENT-SHIPMENT-9999');
    await expect(page.getByRole('button', { name: /Post LND Voucher/i })).toBeDisabled();

    guard.assertClean();
    await assertE2eTenantInvariants(request, 'e2e-5-fx-and-landed-guards');
  });

  test('6. Categories Drawer: Add, Rename, case-insensitive duplicate guard, Archive, Archived tab, Activate', async ({ page, request }) => {
    const guard = attachBrowserErrorGuards(page);
    const initialName = `E2E Solar ${runSuffix}`;
    const renamedName = `E2E Inverters ${runSuffix}`;

    await page.goto('/inventory/products');
    await page.getByRole('button', { name: /Categories/i }).first().click();

    const dialog = page.getByRole('dialog');
    const addInput = dialog.getByPlaceholder(/Category|New category|Add category/i).first();

    await expect(addInput).toBeVisible();
    await addInput.fill(initialName);
    await dialog.getByRole('button', { name: /^Add$/i }).click();

    const row = dialog.locator('li', { hasText: initialName });

    await expect(row).toBeVisible();
    await row.getByRole('button', { name: /Rename|Edit/i }).click();
    const editBox = dialog.locator('ul input').first();

    await expect(editBox).toBeVisible();
    await editBox.fill(renamedName);
    await editBox.press('Enter');

    const renamedRow = dialog.locator('li', { hasText: renamedName });

    await expect(renamedRow).toBeVisible();

    await addInput.fill(renamedName.toLowerCase());
    await dialog.getByRole('button', { name: /^Add$/i }).click();
    await expect(page.getByText(/already exists/i).first()).toBeVisible();

    await renamedRow.getByRole('button', { name: /Archive/i }).click();
    await expect(dialog.locator('li', { hasText: renamedName })).toHaveCount(0);

    await dialog.getByRole('button', { name: /Archived/i }).click();
    const archivedRow = dialog.locator('li', { hasText: renamedName });

    await expect(archivedRow).toBeVisible();
    await archivedRow.getByRole('button', { name: /Activate|Restore/i }).click();
    await expect(dialog.locator('li', { hasText: renamedName })).toHaveCount(0);

    await dialog.getByRole('button', { name: /^Active/i }).click();
    await expect(dialog.locator('li', { hasText: renamedName })).toBeVisible();

    guard.assertClean({ allowHttpStatuses: [409] });
    await assertE2eTenantInvariants(request, 'e2e-6-categories-drawer');
  });
});
