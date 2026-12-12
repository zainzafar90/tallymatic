import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('Purchases restores matched totals, filters and active register across reload and Back', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const query = 'missing-' + crypto.randomUUID();
  const search = page.getByPlaceholder(/Search bill #/i);
  const status = page.getByLabel('Status', { exact: true });
  const mode = page.getByRole('button', { name: 'Payment Method', exact: true });
  const billSummary = page.getByRole('heading', { name: 'Supplier Bills', exact: true }).locator('..').locator('p');
  const paymentSummary = page.getByRole('heading', { name: 'Supplier Payments', exact: true }).locator('..').locator('p');

  await enableModulesForE2e(request);
  await page.goto('/purchases/bills?fromDate=2026-01-01&toDate=2026-12-31&page=1&sortBy=total');
  await search.fill(query);
  await status.click();
  await page.getByRole('option', { name: 'Open / Unpaid' }).click();
  await expect(page).toHaveURL(/statusFilter=open/);
  await expect(page).not.toHaveURL(/page=/);
  await expect(page.getByRole('button', { name: 'Bills (0)', exact: true })).toBeVisible();
  await expect(billSummary).toHaveText(/^Payable [^0-9]*0\.00 · 0 unpaid bills$/);
  await page.reload();
  await expect(search).toHaveValue(query);
  await expect(status).toContainText('Open / Unpaid');
  await expect(page.getByRole('button', { name: 'From', exact: true })).toContainText('2026');
  await expect(page.getByRole('button', { name: 'To', exact: true })).toContainText('2026');
  await expect(billSummary).toHaveText(/^Payable [^0-9]*0\.00 · 0 unpaid bills$/);

  await page.getByRole('button', { name: /^Payments \(/ }).click();
  await expect(page).toHaveURL(/\/purchases\/payments\?/);
  await expect(page).not.toHaveURL(/statusFilter|sortBy/);
  await expect(search).toHaveValue(query);
  await mode.click();
  await page.getByRole('option', { name: 'Cash', exact: true }).click();
  await expect(page).toHaveURL(/paymentMode=cash/);
  await page.getByRole('button', { name: 'Clear date' }).first().click();
  await expect(page).not.toHaveURL(/fromDate/);
  await expect(page).toHaveURL(/toDate=2026-12-31/);
  await page.reload();
  await expect(mode).toContainText('Cash');
  await expect(search).toHaveValue(query);
  await expect(page.getByRole('button', { name: 'Payments (0)', exact: true })).toBeVisible();
  await expect(paymentSummary).toHaveText(/^Total Settled [^0-9]*0\.00$/);

  await page.goBack();
  await expect(page).toHaveURL(/\/purchases\/bills\?/);
  await expect(page).toHaveURL(/sortBy=total/);
  await expect(page.getByRole('button', { name: 'From', exact: true })).toContainText('2026');
  await expect(search).toHaveValue(query);
  await expect(status).toContainText('Open / Unpaid');
  await expect(billSummary).toHaveText(/^Payable [^0-9]*0\.00 · 0 unpaid bills$/);
  guard.assertClean();
});

test('Purchases keeps Supplier, exact ranges and bank filters visible through reloads', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const name = 'Filter Supply ' + crypto.randomUUID().slice(0, 8);
  const supplier = page.getByRole('combobox', { name: 'Supplier', exact: true });
  const ranges = page.getByRole('button', { name: /^More filters/ });
  const apply = page.getByRole('button', { name: 'Apply filters' });

  await enableModulesForE2e(request);

  const vendor = await request.post('/api/masters/suppliers', { data: { businessName: name } });

  expect(vendor.ok(), await vendor.text()).toBe(true);
  await page.goto('/purchases/bills?page=2');
  await page.getByRole('button', { name: 'Bill type' }).click();
  await page.getByRole('option', { name: 'Supplier Credit (VC)' }).click();
  await expect(page).toHaveURL(/billType=VC/);
  await ranges.click();
  await page.getByLabel('Minimum amount').fill('100.01');
  await page.getByLabel('Maximum amount').fill('100.00');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('order');
  await expect(page).not.toHaveURL(/minAmount/);
  await page.getByLabel('Maximum amount').fill('100.01');
  await page.getByLabel('Number from').fill('VI-1');
  await page.getByLabel('Doc No.').fill('REF-1234');
  const response = page.waitForResponse(r => r.url().includes('/api/purchases/overview?') && r.url().includes('minAmount=100.01'));

  await apply.click();
  expect((await response).url()).toContain('registerOnly=1');
  await expect(page).not.toHaveURL(/page=/);
  await expect(page).toHaveURL(/docNo=REF-1234/);
  await supplier.fill(name);
  await page.getByRole('option', { name: new RegExp(name) }).click();
  await expect(page).toHaveURL(/supplierId=/);
  await page.reload();
  await expect(supplier).toHaveValue(name);
  await expect(page.getByRole('button', { name: 'Bill type' })).toHaveText(/Supplier Credit/);
  await ranges.click();
  await expect(page.getByLabel('Minimum amount')).toHaveValue('100.01');
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page).not.toHaveURL(/minAmount|numberFrom|docNo/);
  await expect(supplier).toHaveValue(name);

  await page.getByRole('button', { name: /^Payments \(/ }).click();
  const bank = page.getByRole('button', { name: 'Filter by cash or bank account', exact: true });

  await bank.click();
  await page.getByRole('option').nth(1).click();
  await expect(page).toHaveURL(/bankAccountId=/);
  const selected = await bank.innerText();

  await page.reload();
  await expect(bank).toHaveText(selected);
  await ranges.click();
  await expect(page.getByLabel('Minimum unallocated')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Purchase Orders \(/ }).click();
  await page.getByLabel('Status', { exact: true }).click();
  await page.getByRole('option', { name: 'Partly fulfilled' }).click();
  await expect(page).toHaveURL(/purchaseStatus=partially_fulfilled/);
  await page.reload();
  await expect(page.getByLabel('Status', { exact: true })).toHaveText('Partly fulfilled');
  guard.assertClean();
});
