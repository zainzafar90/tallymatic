import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('analytical transaction types apply to signed results and exports and clear across families', async ({ page, request }, info) => {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const today = new Date().toISOString().slice(0, 10);
  const name = 'Lake Road Trading ' + suffix;

  async function post<T>(path: string, data: object): Promise<T> {
    const res = await request.post('/api/' + path, { data, headers: { 'Idempotency-Key': crypto.randomUUID() } });

    expect(res.ok(), await res.text()).toBe(true);

    return await res.json() as T;
  }

  await enableModulesForE2e(request);
  await post('platform/addons', { addonKey: 'addon_analytical', enabled: true });

  const { product } = await post<{ product: { id: string } }>('masters/products', {
    code: 'P-' + suffix, name: 'Display panel', purchaseCostMajor: '80', salePriceMajor: '125.50',
  });
  const { customer } = await post<{ customer: { id: string } }>('masters/customers', {
    businessName: name, customFields: ['Trade', 'East', '', ''],
  });

  await post('inventory/adjustments', { productId: product.id, direction: 'in', qty: 5, unitCostMajor: '80', date: today });

  const { invoiceId } = await post<{ invoiceId: string }>('sales/invoices', {
    customerId: customer.id, invoiceDate: today, lines: [{ productId: product.id, qty: 3, taxRatePct: 0 }],
  });

  await post('sales/credits', { invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ productId: product.id, qty: 1 }] });
  await page.goto('/reports?reportId=analytical_crosstab');

  const dialog = page.getByRole('dialog');
  const types = dialog.getByRole('button', { name: 'Transaction Type', exact: true });
  const option = (label: string) => page.getByRole('option', { name: label, exact: true });
  const rows = dialog.locator('tbody tr');

  async function run(expected: string, docTypes?: string[]) {
    const sent = page.waitForRequest(req => req.url().endsWith('/api/reports/run'));

    await dialog.getByRole('button', { name: 'Run Report' }).click();

    const body = (await sent).postDataJSON();

    expect(body.docTypes).toEqual(docTypes?.length === 1 ? undefined : docTypes);
    expect(body.docType).toBe(docTypes?.length === 1 ? docTypes[0] : undefined);
    expect(body.customerIds).toEqual([customer.id]);
    expect(body.masterFields).toEqual([['Trade'], [], [], []]);
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(name);
    await expect(rows.locator('td').nth(-2)).toHaveText(expected);
  }

  async function changePreset(label: string) {
    await dialog.getByRole('combobox', { name: 'Report', exact: true }).fill(label);
    await option(label).click();
  }

  await dialog.getByRole('button', { name: 'Customers', exact: true }).click();
  await page.getByRole('combobox', { name: 'Search customer...' }).fill(suffix);
  await page.getByRole('option', { name: new RegExp(name) }).click();
  await page.keyboard.press('Escape');
  await dialog.getByText('Report fields', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Field 1' }).click();
  await option('Trade').click();
  await page.keyboard.press('Escape');
  await expect(option('Trade')).toBeHidden();
  await types.press('Enter');

  const search = page.getByRole('combobox', { name: 'Type to search...' });

  await expect(search).toBeFocused();
  await search.fill('Credit Notes');
  await search.press('Enter');
  await expect(option('Credit Notes')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await run('-125.5', ['SC']);
  await types.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await types.click();
  await option('Invoices').click();
  await expect(rows).toHaveCount(0);
  await expect(types).toHaveText('2 selected');
  await expect(option('Invoices')).toHaveAttribute('aria-selected', 'true');
  await expect(option('Credit Notes')).toHaveAttribute('aria-selected', 'true');
  await page.screenshot({ path: info.outputPath('types-selected.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await run('251', ['SC', 'SI']);
  await rows.locator('td').nth(-2).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('types-combined.png'), animations: 'disabled' });

  const download = page.waitForEvent('download');
  const sent = page.waitForRequest(req => req.url().endsWith('/api/reports/export'));

  await dialog.getByRole('button', { name: 'Export CSV' }).click();
  expect((await sent).postDataJSON().docTypes).toEqual(['SC', 'SI']);

  const content = await readFile(await (await download).path(), 'utf8');

  expect(content.trim().split('\r\n')).toHaveLength(2);
  expect(content).toContain(name);
  expect(content).toContain(',251,');

  await types.click();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(types).toHaveText('All');
  await run('251');
  await types.click();
  await option('Invoices').click();
  await page.keyboard.press('Escape');
  await changePreset('Sales by Product');
  await expect(types).toHaveText('Invoices');
  await changePreset('Bills Data (12-Month Pivot)');
  await expect(types).toHaveText('All');
  await types.click();
  await option('Supplier Bills').click();
  await option('Credit Notes').click();
  await expect(option('Invoices')).toHaveCount(0);
  await expect(types).toHaveText('2 selected');
  await page.keyboard.press('Escape');
  await changePreset('Bill Payments by Supplier');
  await expect(types).toHaveCount(0);
  await changePreset('Bills Data (12-Month Pivot)');
  await expect(types).toHaveText('All');
  guard.assertClean();
});

test('Salesperson reports clear the legacy single type before Run and Export', async ({ page }) => {
  const guard = attachBrowserErrorGuards(page);

  await page.goto('/reports?reportId=workforce_commissions');

  const dialog = page.getByRole('dialog');
  const type = dialog.getByRole('button', { name: 'Transaction Type', exact: true });
  const report = 'Sales by Salesperson Detail';

  await dialog.getByRole('combobox', { name: 'Report', exact: true }).fill(report);
  await page.getByRole('option', { name: report, exact: true }).click();

  for (const name of ['Credit Notes', 'All']) {
    await type.click();
    await page.getByRole('option', { name, exact: true }).click();
    await expect(type).toHaveText(name);

    const response = page.waitForResponse(res => res.url().endsWith('/api/reports/run'));

    await dialog.getByRole('button', { name: 'Run Report' }).click();

    const result = await response;
    const payload = result.request().postDataJSON();

    expect(result.status()).toBe(200);
    expect(payload.docType).toBe(name === 'All' ? undefined : 'SC');
    expect(payload.docTypes).toBeUndefined();
  }

  const response = page.waitForResponse(res => res.url().endsWith('/api/reports/export'));

  await dialog.getByRole('button', { name: 'Export CSV' }).click();

  const csv = await response;

  expect(csv.status()).toBe(200);
  expect(csv.request().postDataJSON().docType).toBeUndefined();
  guard.assertClean();
});
