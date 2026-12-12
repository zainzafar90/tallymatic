import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('grouped bank controls keep PDC counts separate and clear on a change of report', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);

  await enableModulesForE2e(request);
  await page.goto('/reports?reportId=cash_bank_reconciliation');

  const dialog = page.getByRole('dialog');
  const preset = dialog.getByRole('combobox', { name: 'Report', exact: true });
  const run = dialog.getByRole('button', { name: 'Run Report' });
  const choose = async (name: string) => {
    await preset.fill(name);
    await page.getByRole('option', { name, exact: true }).click();
  };

  await choose('Grouped Bank Activity');
  await dialog.getByLabel('Date range', { exact: true }).click();
  await page.getByRole('option', { name: 'Year to date', exact: true }).click();
  await dialog.getByLabel('Include brought forward').check();
  await dialog.getByLabel(/Show current pending PDC/).check();
  await dialog.getByRole('button', { name: 'Bank / Cash Account', exact: true }).click();

  const accounts = page.getByRole('listbox', { name: 'Bank / Cash Account' }).getByRole('option');

  await accounts.nth(0).click();
  await accounts.nth(1).click();
  await page.keyboard.press('Escape');
  await dialog.getByLabel('Display field').click();
  await page.getByRole('option', { name: 'Code', exact: true }).click();
  await dialog.getByLabel('Group by', { exact: true }).click();
  await page.getByRole('option', { name: 'Bank', exact: true }).click();
  await expect(dialog.getByLabel('Display field')).toHaveCount(0);

  const response = page.waitForResponse(r => r.url().endsWith('/api/reports/run'));

  await run.click();

  const res = await response;
  const input = res.request().postDataJSON();

  expect(input.bankAccountIds).toHaveLength(2);
  expect(input.bankDisplay).toBeUndefined();
  expect(input.bankGroup).toBe('bank');
  expect(res.ok()).toBe(true);
  expect((await res.json()).report.columns.map((column: { key: string }) => column.key))
    .toEqual(['group', 'opening', 'moneyIn', 'moneyOut', 'net', 'closing', 'pendingPdcs']);
  await choose('Bank Activity Summary');
  await expect(dialog.getByLabel(/Show current pending PDC/)).toHaveCount(0);

  const next = page.waitForResponse(r => r.url().endsWith('/api/reports/run'));

  await run.click();
  expect((await next).ok()).toBe(true);
  guard.assertClean();
});
