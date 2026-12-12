import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('comparison periods are explicit in the drawer and exported rows', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);

  await enableModulesForE2e(request);
  await page.goto('/reports?reportId=receivables_aging');

  const dialog = page.getByRole('dialog');
  const name = 'Sales and Recovery Data with Comparative';
  const report = dialog.getByRole('combobox', { name: 'Report', exact: true });

  await report.fill(name);
  await page.getByRole('option', { name, exact: true }).click();
  await expect(dialog.getByLabel('Date range', { exact: true })).toContainText('Year to date');

  const response = page.waitForResponse(r => r.url().endsWith('/api/reports/run'));

  await dialog.getByRole('button', { name: 'Run Report' }).click();

  const { report: result } = await (await response).json();

  expect(result.totals.fromDate).toBe(result.totals.toDate.slice(0, 4) + '-01-01');

  const file = page.waitForEvent('download');

  await dialog.getByRole('button', { name: 'Export CSV' }).click();

  const csv = await readFile(await (await file).path(), 'utf8');

  expect(csv).toContain('Current Dates');
  expect(csv).toContain('Comparison Dates');
  await report.fill('Sale Recovery (By Creation Date)');
  await page.getByRole('option', { name: 'Sale Recovery (By Creation Date)', exact: true }).click();
  await expect(dialog.getByLabel('Date range', { exact: true })).toContainText('All dates');
  await expect(dialog.getByLabel('Compare from', { exact: true })).toHaveCount(0);
  guard.assertClean();
});

test('balance summaries exclude zero rows on request and clear the choice on a statement', async ({ page }) => {
  const guard = attachBrowserErrorGuards(page);

  await page.goto('/reports?reportId=party_statements');

  const dialog = page.getByRole('dialog');
  const report = dialog.getByRole('combobox', { name: 'Report', exact: true });
  const option = dialog.getByRole('checkbox', { name: 'Exclude zero balances' });

  async function choose(name: string) {
    await report.fill(name);
    await page.getByRole('option', { name, exact: true }).click();
  }

  await choose('Customer Balances Statement');
  await expect(option).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Customers', exact: true }).click();
  const options = page.getByRole('listbox').getByRole('option');

  await options.first().click();
  await options.nth(1).click();
  await page.keyboard.press('Escape');
  await option.focus();
  await page.keyboard.press('Space');
  await expect(option).toBeChecked();

  const response = page.waitForResponse(r => r.url().endsWith('/api/reports/run'));

  await dialog.getByRole('button', { name: 'Run Report' }).click();

  const result = await response;

  expect(result.status()).toBe(200);
  expect(result.request().postDataJSON()).toMatchObject({ excludeZero: true });
  expect(result.request().postDataJSON().customerIds).toHaveLength(2);
  await choose('Combined Account Balances Summary');
  await expect(option).toBeChecked();
  await choose('Customer Statement');
  await expect(option).toHaveCount(0);
  await choose('Supplier Balances Statement');
  await expect(dialog.getByRole('button', { name: 'Suppliers', exact: true })).toBeVisible();
  await expect(option).not.toBeChecked();
  guard.assertClean();
});
