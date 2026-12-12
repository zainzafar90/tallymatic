import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards } from './e2e-helpers.js';

test('named dashboards restore, switch, edit and delete without changing the reporting period', async ({ page }) => {
  const guard = attachBrowserErrorGuards(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const bank = page.getByRole('heading', { name: 'Bank & Cash Balances' });
  const selector = page.getByLabel('Dashboard view', { exact: true });
  const dialog = page.getByRole('dialog');
  const name = dialog.getByLabel('View name');
  const save = dialog.getByRole('button', { name: 'Save', exact: true });

  await page.goto('/?period=month');
  await expect(bank).toBeVisible();
  await button('New view').press('Enter');
  await expect(save).toBeDisabled();
  await name.fill('All widgets');
  await expect(dialog.getByRole('alert')).toContainText('another name');
  await name.fill('Collections');
  await dialog.getByRole('switch', { name: 'Bank & Cash Balances' }).press('Space');
  await expect(dialog.getByRole('switch', { name: 'Bank & Cash Balances' })).not.toBeChecked();
  await page.screenshot({ animations: 'disabled', path: test.info().outputPath('widgets.png') });
  await save.click();
  await expect(bank).toHaveCount(0);
  await expect(selector).toContainText('Collections');
  await page.reload();
  await expect(selector).toContainText('Collections');
  await expect(bank).toHaveCount(0);
  await button('New view').click();
  await name.fill('Payments');
  await dialog.getByRole('switch', { name: 'Bank & Cash Balances' }).click();
  await save.click();
  await expect(bank).toBeVisible();
  await selector.click();
  await page.getByRole('option', { name: 'Collections' }).click();
  await expect(bank).toHaveCount(0);
  await button('Edit view').click();
  await name.fill('Daily');
  await save.click();
  await expect(selector).toContainText('Daily');
  await button('Edit view').click();
  await button('Delete view').click();
  await button('Delete view').click();
  await expect(selector).toContainText('All widgets');
  await expect(bank).toBeVisible();
  await expect(page).toHaveURL(/period=month/);
  await selector.click();
  await expect(page.getByRole('option', { name: 'Daily' })).toHaveCount(0);
  await expect(page.getByRole('option', { name: 'Payments' })).toBeVisible();
  await page.keyboard.press('Escape');
  guard.assertClean();
});

test('registers remember separate labels, widths and visibility while preserving sort keys and reset', async ({ page }) => {
  const guard = attachBrowserErrorGuards(page);
  const editor = page.getByRole('button', { name: 'Manage columns' });
  const dialog = page.getByRole('dialog', { name: 'Manage columns' });
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  const header = (name: string) => page.getByRole('columnheader', { name, exact: true });

  for (const [path, label, title] of [['/sales/invoices', 'Customer', 'Dealer'], ['/purchases/bills', 'Supplier', 'Distributor']] as const) {
    await page.goto(path);
    await expect(header('Total')).toBeVisible();
    await editor.click();
    await dialog.getByLabel('Label for ' + label).fill(title);
    await dialog.getByRole('switch', { name: 'Show Total', exact: true }).click();
    const width = dialog.getByLabel('Width for ' + label + ' in pixels');

    await width.fill('1');
    await save.click();
    await expect(width).toBeFocused();
    await width.fill('275');
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('columns-' + label + '.png') });
    await save.click();
    await expect(header('Total')).toHaveCount(0);
    await expect(header(title)).toHaveCSS('width', '275px');
    await header(title).getByRole('button').click();
    await expect(page).toHaveURL(new RegExp('sortBy=' + label.toLowerCase()));
    await page.reload();
    await expect(header(title)).toHaveAttribute('aria-sort', 'ascending');
    await expect(header(title)).toHaveCSS('width', '275px');
    await expect(header('Total')).toHaveCount(0);
    await expect(header('Actions')).toBeVisible();
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('register-' + label + '.png') });
  }

  await page.goto('/sales/returns');
  await expect(header('Customer')).toBeVisible();
  await page.goto('/sales/invoices');
  await expect(header('Dealer')).toBeVisible();
  await editor.click();
  await dialog.getByRole('button', { name: 'Reset columns' }).click();
  await page.keyboard.press('Escape');
  await expect(header('Dealer')).toBeVisible();
  await editor.click();
  await dialog.getByRole('button', { name: 'Reset columns' }).click();
  await save.click();
  await page.reload();
  await expect(header('Customer')).toBeVisible();
  await expect(header('Total')).toBeVisible();
  await page.goto('/purchases/bills');
  await expect(header('Distributor')).toBeVisible();
  guard.assertClean();
});
