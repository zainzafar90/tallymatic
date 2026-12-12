import { expect, test, type APIRequestContext } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

async function seed(request: APIRequestContext) {
  const suffix = crypto.randomUUID().slice(0, 6);
  const customFields = ['Karachi', 'Wholesale', '', ''];

  async function post<T>(path: string, data: object) {
    const res = await request.post('/api/' + path, { data, headers: { 'Idempotency-Key': crypto.randomUUID() } });

    expect(res.status(), await res.text()).toBe(201);

    return await res.json() as T;
  }

  await enableModulesForE2e(request);
  const { today } = await (await request.get('/api/purchases/overview')).json() as { today: string };
  const { supplier } = await post<{ supplier: { id: string } }>('masters/suppliers', {
    businessName: 'Summit Supply ' + suffix, customFields,
  });
  const { customer } = await post<{ customer: { id: string } }>('masters/customers', {
    businessName: 'Cedar Electronics ' + suffix, customFields,
  });
  const { product } = await post<{ product: { id: string } }>('masters/products', {
    code: 'REG-' + suffix, name: 'Adapter ' + suffix, salePriceMajor: '1250.50', purchaseCostMajor: '900.25',
  });
  const { bill } = await post<{ bill: { billNumber: string } }>('purchases/bills', {
    supplierId: supplier.id, billDate: today, reference: 'PO-737',
    lines: [{ productId: product.id, qty: 5, unitCostMajor: '900.25' }],
    inlinePayment: { paymentMode: 'cash', amountMajor: '350.50', reference: 'Counter' },
  });
  const invoice = await post<{ invoiceId: string; invoiceNumber: string }>('sales/invoices', {
    customerId: customer.id, invoiceDate: today, reference: 'Order 561', priceListId: null,
    lines: [{ productId: product.id, qty: 2 }], inlineReceipt: { paymentMode: 'cash', amountMajor: '550.75', reference: 'Deposit' },
  });

  await post('sales/credits', {
    invoiceId: invoice.invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ productId: product.id, qty: 1 }],
  });

  const { branches } = await (await request.get('/api/shell/summary')).json() as { branches: { id: string; isDefault: boolean }[] };
  const branch = branches.find(b => b.isDefault);

  if (!branch) {
    throw new Error('Expected default Branch');
  }

  const scoped = await request.get('/api/purchases/all?partyIds=' + supplier.id, { headers: { 'X-Branch-Id': branch.id } });

  expect(await scoped.json()).toMatchObject({ count: 2 });

  return { suffix, invoice, bill, supplier, customer };
}

for (const phone of [false, true]) {
  const width = phone ? 375 : 1440;
  const theme = phone ? 'dark' : 'light';

  test.describe('Combined registers at ' + width, () => {
    test.use({ viewport: { width, height: 860 }, colorScheme: theme, hasTouch: phone });

    test('shows linked documents, retains URL filters and opens source registers', async ({ request, page }, info) => {
      const guard = attachBrowserErrorGuards(page);
      const { suffix, invoice, bill, supplier, customer } = await seed(request);
      const rows = page.locator('tbody tr');
      const capture = async (area: string) => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: info.outputPath(area + '-' + width + '.png') });
      };
      const clear = async () => {
        if (phone) {
          await page.getByRole('button', { name: /^Filters/ }).tap();
        }

        await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
      };

      await page.addInitScript(value => localStorage.setItem('tezaccount-theme', value), theme);
      await page.goto('/sales/all?partyIds=' + customer.id);
      await expect(rows).toHaveCount(3);
      await expect(rows.filter({ hasText: 'Sales Invoice' })).toContainText('699.75');
      await expect(rows.filter({ hasText: 'Sales Receipt' })).toContainText('550.75');
      await capture('sales');

      if (phone) {
        await page.getByLabel('Sort by', { exact: true }).tap();
        await page.getByRole('option', { name: 'Total', exact: true }).tap();
      } else {
        await page.getByRole('columnheader', { name: 'Total', exact: true }).getByRole('button').click();
      }

      await expect(page).toHaveURL(/sortBy=total/);
      await expect(rows.first()).toContainText(invoice.invoiceNumber);
      await page.getByLabel('Type', { exact: true }).click();
      await page.getByRole('option', { name: 'Sales Credit' }).click();
      await expect(rows).toHaveCount(1);
      await page.reload();
      await expect(rows).toContainText('Sales Credit');
      await clear();
      await expect(page).not.toHaveURL(/kind=|partyIds=/);
      await page.getByPlaceholder(/Search by document/).fill(suffix);
      await expect(rows).toHaveCount(3);
      await page.getByRole('button', { name: 'Open ' + invoice.invoiceNumber + ' in its register' }).press('Enter');
      await expect(page).toHaveURL(/sales\/invoices\?q=/);
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText(invoice.invoiceNumber);
      await page.goBack();
      await expect(rows).toHaveCount(3);
      await page.goto('/purchases/all?partyIds=' + supplier.id);
      await expect(rows).toHaveCount(2);
      await expect(rows.filter({ hasText: bill.billNumber })).toContainText('4,150.75');
      await expect(rows.filter({ hasText: 'Supplier Payment' })).toContainText('350.50');
      await capture('purchases');
      await page.getByPlaceholder(/Search by document/).fill('absent'.repeat(21));
      await expect(page.getByText('No matching documents')).toBeVisible();
      await clear();
      await page.getByRole('button', { name: 'Open ' + bill.billNumber + ' in its register' }).click();
      await expect(page).toHaveURL(/purchases\/bills\?q=/);
      await expect(rows.first()).toContainText(bill.billNumber);
      guard.assertClean();
    });
  });
}

test('register retries a failed read and reuses Custom Field choices on a narrow phone', async ({ request, page }, info) => {
  const guard = attachBrowserErrorGuards(page);
  const { customer, invoice } = await seed(request);
  const gate = Promise.withResolvers<void>();
  let fields = 0;
  let requests = 0;

  await page.setViewportSize({ width: 320, height: 815 });
  await page.route('**/api/sales/all/fields', async route => {
    fields += 1;
    await route.continue();
  });
  await page.route('**/api/sales/all?*', async route => {
    requests += 1;

    if (requests === 1) {
      await gate.promise;
      await route.fulfill({ status: 409, json: { message: 'Simulated read conflict' } });

      return;
    }

    await route.continue();
  });
  await page.goto('/sales/all?partyIds=' + customer.id);
  await expect(page.getByText('Loading documents', { exact: true }).first()).toBeVisible();
  gate.resolve();
  await expect(page.getByRole('alert')).toContainText('Could not load documents');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(3);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: /^Filters/ }).dblclick();
  await expect(page.getByRole('button', { name: /^Filters/ })).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: /^Filters/ }).press('Enter');
  await page.getByText('Report fields', { exact: true }).click();
  await page.getByLabel('Field 1', { exact: true }).first().click();
  await page.getByRole('option', { name: 'Karachi', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/masterFields=/);
  await page.getByPlaceholder(/Search by document/).fill('Order 561');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody tr')).toContainText(invoice.invoiceNumber);
  await expect(page.getByText('1 document', { exact: true })).toBeVisible();
  expect(fields).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('register-filters-320.png') });
  guard.assertClean({ allowHttpStatuses: [409] });
});
