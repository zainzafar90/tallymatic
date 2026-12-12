import { expect, test } from '@playwright/test';
import { todayPktIsoDate } from '../apps/web/src/app/format-date.js';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('Quotations combines Customer, mobile, month, status and exact ranges, restores sort and clears filters', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const name = 'Dealer ' + suffix;

  await enableModulesForE2e(request);

  const buyer = await request.post('/api/masters/customers', {
    data: { businessName: name, mobile: '0300-512 9476' },
  });
  const product = await request.post('/api/masters/products', {
    data: { code: 'QUOTE-' + suffix, name: 'Display ' + suffix, salePriceMajor: '1000', purchaseCostMajor: '800' },
  });

  expect(buyer.status(), await buyer.text()).toBe(201);
  expect(product.status(), await product.text()).toBe(201);

  const customerId = ((await buyer.json()) as { customer: { id: string } }).customer.id;
  const productId = ((await product.json()) as { product: { id: string } }).product.id;

  async function quote(unitPriceMajor: string) {
    const result = await request.post('/api/sales/pipeline', {
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      data: {
        docType: 'SQ', customerId, docDate: todayPktIsoDate(), reference: 'Doc-' + suffix,
        lines: [{ productId, qty: 1, unitPriceMajor }],
      },
    });

    expect(result.status(), await result.text()).toBe(201);

    return ((await result.json()) as { document: { docNumber: string } }).document.docNumber;
  }

  const higher = await quote('1000.02');
  const lower = await quote('1000.01');
  const selection = page.getByRole('button', { name: 'All customers...' });
  const search = page.getByRole('textbox', { name: /Quotation #, Doc No/ });
  const mobile = page.getByLabel('Customer mobile');
  const table = page.getByRole('table');
  const rows = table.locator('tbody tr');
  const sortTotal = table.getByRole('columnheader', { name: 'Total' });

  await page.goto('/sales/quotations?page=1');
  await selection.click();
  await page.getByPlaceholder('Search customer...').fill(suffix);
  await page.getByRole('checkbox', { name: new RegExp(name) }).click();
  await page.keyboard.press('Escape');
  await expect(selection).toContainText(name);
  await expect(rows).toHaveCount(2);
  await expect(page).not.toHaveURL(/page=/);
  await search.fill(suffix);
  await page.getByRole('button', { name: 'This Month' }).click();
  await page.getByRole('button', { name: 'In Progress', exact: true }).first().click();
  await mobile.fill('99999');
  await expect(table).toContainText('No quotations yet.');
  await mobile.fill('03005129476');
  await expect(rows).toHaveCount(2);
  await sortTotal.getByRole('button').click();
  await expect(sortTotal).toHaveAttribute('aria-sort', 'ascending');
  await expect(rows.first()).toContainText(lower);
  await sortTotal.getByRole('button').click();
  await expect(rows.first()).toContainText(higher);
  await page.getByRole('button', { name: 'More filters' }).click();
  await page.getByLabel('Number from').fill(higher);
  await page.getByLabel('Number to').fill(lower);
  await page.getByLabel('Doc No.', { exact: true }).fill('Doc-' + suffix);
  await page.getByLabel('Minimum amount').fill('1000.02');
  await page.getByLabel('Maximum amount').fill('1000.01');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('alert')).toContainText('Check the order');
  await page.getByLabel('Minimum amount').fill('1000.01');
  await page.getByLabel('Minimum amount').press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(lower);

  const filters = Object.fromEntries(new URL(page.url()).searchParams);

  expect(filters).toMatchObject({
    q: suffix, customerIds: customerId, status: 'in_progress', mobile: '03005129476',
    dateFrom: expect.stringMatching(/-01$/), dateTo: expect.any(String), docNo: 'Doc-' + suffix,
    sortBy: 'total', numberFrom: higher, numberTo: lower, minAmount: '1000.01', maxAmount: '1000.01',
  });

  await page.reload();
  await expect(search).toHaveValue(suffix);
  await expect(selection).toContainText(name);
  await expect(mobile).toHaveValue('03005129476');
  await expect(sortTotal).toHaveAttribute('aria-sort', 'descending');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(lower);
  await expect(page.getByRole('button', { name: 'More filters' })).toContainText('5');
  await table.getByRole('button', { name: lower }).click();
  await expect(page).toHaveURL(/quotations\/edit/);
  await page.goBack();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(lower);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual(filters);
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(selection).toContainText('All customers...');
  await expect(mobile).toHaveValue('');
  await expect(rows.nth(1)).toBeVisible();
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ sortBy: 'total' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  guard.assertClean();
});
