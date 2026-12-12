import { expect, test } from '@playwright/test';
import { assertE2eTenantInvariants, attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test.describe('Cash & Bank, Reconciliation, and Reports Center', () => {
  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);
  });

  test('1. records an expense voucher and saves a bank reconciliation', async ({ page, request }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.goto('/accounts/cash-bank');
    await expect(page.getByRole('heading', { name: 'Account Balances' })).toBeVisible();

    await page.getByRole('button', { name: 'Record Entry' }).click();
    await page.getByRole('menuitem', { name: 'Other Payment / Expense' }).click();

    const dialog = page.getByRole('dialog');

    await dialog.getByLabel('Pay From Cash / Bank').click();
    await page.getByRole('option').first().click();

    await dialog.getByLabel('Expense Category').click();
    await page.getByRole('option').first().click();

    await dialog.locator('#bank-amt').fill('250');
    await dialog.getByLabel('Notes / Description').fill('E2E shop supplies');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(/Expense saved/i)).toBeVisible({ timeout: 15_000 });

    await page.getByRole('tab', { name: 'Reconcile', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Bank Reconciliation' })).toBeVisible();

    await page.getByLabel('Bank / Cash Account').click();
    await page.getByRole('option').first().click();

    const firstRowCheck = page.locator('tbody input[type="checkbox"]').first();

    await expect(firstRowCheck).toBeVisible();
    await firstRowCheck.check();

    await expect(page.getByText(/Selected lines · 1/)).toBeVisible();
    await page.getByRole('button', { name: 'Entry date from' }).click();
    await page.getByRole('button', { name: /^Today \(/ }).click();
    await expect(page.getByText(/Selected lines · 0/)).toBeVisible();
    await page.getByRole('checkbox', { name: 'Select all visible lines' }).check();
    await expect(firstRowCheck).toBeChecked();
    await expect(page.getByText('Selected out', { exact: false })).toBeVisible();
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('admin-reconcile-1440.png') });
    const statementDate = page.getByRole('button', { name: 'Statement Date' });

    await page.locator('#rec-bal').fill('1.001');
    await expect(page.getByRole('button', { name: 'Save Reconciliation' })).toBeDisabled();
    await statementDate.click();
    await page.locator('td[data-day]:not([data-selected]) button').first().click();
    await expect(page.locator('#rec-bal')).toHaveValue('');
    await statementDate.click();
    await page.getByRole('button', { name: /^Today \(/ }).click();
    await expect(firstRowCheck).toBeVisible();
    await expect(firstRowCheck).not.toBeChecked();
    await firstRowCheck.check();
    const clearedText = await page.getByText('Cleared Balance', { exact: true }).locator('..').locator('p.font-mono-num').innerText();
    const clearedNumeric = clearedText.replace(/[^0-9.-]/g, '');

    await page.locator('#rec-bal').fill(clearedNumeric || '0');
    await page.getByRole('button', { name: 'Save Reconciliation' }).click();
    await expect(page.getByText(/Reconciled \d+ entr/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Past Reconciliations')).toBeVisible();

    guard.assertClean();
    await assertE2eTenantInvariants(request, 'e2e-banking-reconcile');
  });

  test('2. runs Trial Balance in Reports Center on Accrual and Cash basis', async ({ page, request }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.goto('/reports');
    await expect(page.getByRole('heading', { name: /Reports/i }).first()).toBeVisible();

    await page.getByPlaceholder(/Search/i).fill('Trial Balance');
    const runBtn = page.getByRole('button', { name: 'Trial Balance', exact: true });

    await expect(runBtn).toBeVisible();
    await runBtn.click();

    const dialog = page.getByRole('dialog');
    const runReportBtn = dialog.getByRole('button', { name: /Run Report/i });

    await expect(runReportBtn).toBeVisible();
    await runReportBtn.click();
    await expect(dialog.locator('table')).toBeVisible({ timeout: 15_000 });

    await dialog.getByRole('button', { name: /^Cash$/ }).click();
    await dialog.getByRole('button', { name: /Run Report/i }).click();
    await expect(dialog.locator('table')).toBeVisible({ timeout: 15_000 });

    guard.assertClean();
    await assertE2eTenantInvariants(request, 'e2e-reports-trial-balance');
  });
});
