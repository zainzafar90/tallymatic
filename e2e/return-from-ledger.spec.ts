import { expect, test, type PlaywrightTestArgs } from '@playwright/test';
import { assertE2eTenantInvariants, attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('Customer Ledger returns the exact sold line and previews the bill and Customer balances', returnFromLedger);
test('Customer Ledger handles a faulty item at phone width', async ({ page, request }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await returnFromLedger({ page, request });
});

test('Customer Ledger keeps return controls accessible at tablet width', async ({ page, request }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await returnFromLedger({ page, request });
});

async function returnFromLedger({ page, request }: Pick<PlaywrightTestArgs, 'page' | 'request'>) {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());

  await enableModulesForE2e(request);

  async function post<T>(path: string, data: object) {
    const response = await request.post('/api/' + path, { headers: { 'Idempotency-Key': crypto.randomUUID() }, data });

    expect(response.status(), await response.text()).toBe(201);

    return await response.json() as T;
  }

  const { customer } = await post<{ customer: { id: string } }>('masters/customers', {
    accountNumber: 'LR' + suffix, businessName: 'Ledger Returns ' + suffix, termDays: 30,
  });
  const { supplier } = await post<{ supplier: { id: string } }>('masters/suppliers', {
    accountNumber: 'LS' + suffix, businessName: 'Supplier ' + suffix, termDays: 30,
  });
  const product = async (name: string, price: string) => {
    const result = await post<{ product: { id: string } }>('masters/products', {
      name: name + ' ' + suffix, code: name + suffix, salePriceMajor: price, purchaseCostMajor: '200',
      defaultSupplierWarrantyDays: 90, defaultCustomerWarrantyDays: 30,
    });

    return result.product.id;
  };
  const display = await product('Display', '1000');
  const cable = await product('Cable', '500');

  await post('purchases/bills', {
    supplierId: supplier.id, billDate: date,
    lines: [display, cable].map(productId => ({ productId, qty: productId === display ? 6 : 1, unitCostMajor: '200', supplierWarrantyDays: 90 })),
  });
  const invoice = (lines: object[]) => post<{ invoiceId: string; invoiceNumber: string }>('sales/invoices', {
    customerId: customer.id, invoiceDate: date, notes: 'Counter test ' + suffix, lines,
  });
  const older = await invoice([{ productId: display, qty: 4 }]);
  const recent = await invoice([{ productId: display, qty: 2, discountPct: 10 }, { productId: cable, qty: 1 }]);

  await page.goto('/khata?party=' + customer.id);
  await page.getByRole('button', { name: 'Monthly Ledger' }).click();
  const ledger = page.getByRole('dialog').filter({ hasText: 'Brought Forward' });
  const sold = ledger.getByRole('row').filter({ hasText: recent.invoiceNumber }).getByRole('listitem').filter({ hasText: 'Display ' + suffix });

  await expect(sold).toContainText('2 × 1,000.00 - 200.00 discount = 1,800.00');
  const narrow = (page.viewportSize()?.width ?? 0) < 1024;

  if (narrow) {
    const ledgerTable = ledger.getByRole('table');

    expect(await ledgerTable.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await ledger.locator('button[aria-expanded="false"]').first().click();
    await expect(ledger.getByRole('button', { name: 'Last Month' })).toBeVisible();
    await ledger.locator('button[aria-expanded="true"]').first().click();
  }

  await sold.getByRole('button', { name: 'Return or claim' }).click();

  const drawer = page.getByRole('dialog', { name: /Quick Return/ });

  await expect(drawer).toContainText('Returnable: 2 of 2');
  await expect(drawer).not.toContainText('Cable ' + suffix);
  const selected = drawer.locator('button[aria-pressed="true"]').filter({ hasText: recent.invoiceNumber });

  await expect(selected).toContainText('Display ' + suffix);
  expect(await selected.locator('p').first().evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect(await selected.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await drawer.getByRole('button', { name: /Warranty Claim \(Defective\)/ }).click();
  await drawer.getByRole('button', { name: '1-for-1 Swap' }).click();
  await expect(drawer.getByLabel('Replacement Stock Lot')).toBeVisible();
  await drawer.getByRole('button', { name: 'Cut Off Invoice', exact: true }).click();
  await expect(drawer.getByRole('status')).toContainText('900.00');
  await expect(drawer.getByRole('status')).toContainText('1,400.00');
  await expect(drawer.getByRole('status')).toContainText('5,400.00');
  await drawer.getByLabel(/Reason \/ Notes/).fill('Counter display fault');
  await drawer.getByRole('button', { name: 'Post Warranty Claim' }).click();
  await expect(drawer).toHaveCount(0);
  await expect(ledger.getByRole('link', { name: /Invoice credit/ })).toContainText(recent.invoiceNumber);
  await expect(ledger.getByRole('link', { name: /Invoice credit/ })).toContainText('900.00');

  for (const [bill, expected] of [[older, 4000], [recent, 1400]] as const) {
    const detail = await request.get('/api/sales/invoices/' + bill.invoiceId + '/detail');

    expect(await detail.json()).toMatchObject({ invoice: { balanceDue: expected } });
  }

  if (page.viewportSize()?.width === 768) {
    const rename = await request.patch('/api/masters/products/' + display, { data: { name: 'Panel ' + suffix } });

    expect(rename.ok(), await rename.text()).toBe(true);
    await page.evaluate(() => window.localStorage.setItem('tezaccount-locale', 'roman'));
    await page.reload();
    await page.getByRole('button', { name: 'Mahana Ledger' }).click();

    const roman = page.getByRole('dialog').filter({ hasText: 'Pichla Balance' });
    const row = roman.getByRole('row').filter({ hasText: recent.invoiceNumber }).filter({ hasText: 'riayat' });

    await expect(row).toContainText('Counter test ' + suffix);
    await expect(row).toContainText('Display ' + suffix);
    await expect(row).not.toContainText('Panel ' + suffix);
    await expect(row.getByRole('button', { name: 'Wapasi ya claim' }).first()).toBeVisible();
    await expect(roman.getByRole('link', { name: /Invoice credit/ })).toContainText('900.00');
  }

  await assertE2eTenantInvariants(request, 'claim-from-ledger');
  guard.assertClean();
}
