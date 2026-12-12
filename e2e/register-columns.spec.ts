import { expect, test, type Page } from '@playwright/test';
import { attachBrowserErrorGuards } from './e2e-helpers.js';

const settings = '/settings?settingsTab=columns';

function controls(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Manage columns' });
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  const reset = dialog.getByRole('button', { name: 'Reset columns' });
  const header = (name: string) => page.getByRole('columnheader', { name, exact: true });
  const open = page.getByRole('button', { name: 'Manage columns' });

  return { dialog, save, reset, header, open };
}

for (const width of [375, 1440]) {
  test('Columns Management edits scoped register fields at ' + width, async ({ page }, info) => {
    const guard = attachBrowserErrorGuards(page);
    const { dialog, save, open } = controls(page);
    const select = (name: string) => page.getByRole('button', { name, exact: true });
    const pick = (name: string) => page.getByRole('option', { name, exact: true });
    const receipts = page.getByRole('region', { name: 'Receipts', exact: true });
    const capture = async (label: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ animations: 'disabled', path: info.outputPath('columns-' + label + '-' + width + '.png') });
    };

    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(theme => localStorage.setItem('tezaccount-theme', theme), width < 500 ? 'dark' : 'light');
    await page.goto(settings);
    await expect(open).toHaveCount(7);
    await select('Registers All registers').press('Enter');
    await pick('Receipts').click();
    await pick('Supplier Payments').click();
    await page.keyboard.press('Escape');
    await expect(open).toHaveCount(2);
    await select('Fields All fields').click();
    await pick('Total Settled').click();
    await pick('Customer').click();
    await page.keyboard.press('Escape');
    await expect(receipts.getByRole('row')).toHaveCount(3);
    await receipts.getByRole('button', { name: 'Manage columns' }).press('Enter');
    const label = dialog.getByLabel('Label for Customer');
    const pixels = dialog.getByLabel('Width for Customer in pixels');

    await label.fill('X'.repeat(340));
    await expect(label).toHaveValue('X'.repeat(60));
    await label.fill('Buyer');
    await pixels.fill('801');
    await save.click();
    await expect(pixels).toBeFocused();
    await pixels.fill('230');
    await dialog.getByRole('switch', { name: 'Show Total Settled' }).press('Space');
    await capture('edit');
    await save.dblclick();
    await expect(dialog).toBeHidden();
    await expect(receipts).toContainText('Buyer');
    await expect(receipts).toContainText('230');
    await expect(receipts).toContainText('Hidden');
    await receipts.scrollIntoViewIfNeeded();
    await capture('settings');
    await select('Visibility All columns').click();
    await pick('Hidden').click();
    await expect(open).toHaveCount(1);
    await expect(receipts.getByRole('row')).toHaveCount(2);
    await page.goto('/sales/receipts');
    const { header, reset } = controls(page);

    await expect(header('Buyer')).toHaveCSS('width', '230px');
    await expect(header('Total Settled')).toHaveCount(0);
    await header('Buyer').getByRole('button').click();
    await expect(page).toHaveURL(/sortBy=customer/);
    await page.reload();
    await expect(header('Buyer')).toHaveAttribute('aria-sort', 'ascending');
    await open.click();
    await reset.click();
    await page.keyboard.press('Escape');
    await expect(header('Buyer')).toBeVisible();
    await open.click();
    await reset.click();
    await save.click();
    await page.reload();
    await expect(header('Customer')).toBeVisible();
    await expect(header('Total Settled')).toBeVisible();
    guard.assertClean();
  });
}

test('Supplier Payments and combined registers retain independent layouts and detect stale edits', async ({ page, context }, info) => {
  const guard = attachBrowserErrorGuards(page);
  const { dialog, open, save, header } = controls(page);

  await page.goto('/purchases/payments?q=missing-' + crypto.randomUUID());
  await open.click();
  await dialog.getByLabel('Label for Supplier').fill('Vendor');
  await dialog.getByRole('switch', { name: 'Show WHT' }).click();
  await save.click();
  await expect(header('Vendor')).toBeVisible();
  await expect(header('WHT')).toHaveCount(0);
  await expect(page.getByText('No supplier payments recorded yet.')).toHaveAttribute('colspan', '6');
  await open.click();
  const other = await context.newPage();
  const second = controls(other);

  await other.goto('/purchases/payments');
  await second.open.click();
  await second.dialog.getByLabel('Label for Supplier').fill('Distributor');
  await second.save.click();
  await expect(second.header('Distributor')).toBeVisible();
  await expect(dialog.getByRole('alert')).toContainText('another tab');
  await expect(save).toBeDisabled();
  await other.close();
  await page.keyboard.press('Escape');
  await expect(header('Distributor')).toBeVisible();
  await page.goto('/sales/all');
  await open.click();
  await expect(dialog.getByRole('switch', { name: 'Show Document' })).toBeDisabled();
  await dialog.getByLabel('Label for Party').fill('Trade account');
  await dialog.getByLabel('Width for Party').fill('260');
  await dialog.getByRole('switch', { name: 'Show Remaining' }).click();
  await save.click();
  await page.reload();
  await expect(header('Trade account')).toHaveCSS('width', '260px');
  await expect(header('Remaining')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('columns-sales-1440.png') });
  await page.setViewportSize({ width: 375, height: 850 });
  await page.reload();
  await expect(page.locator('tbody tr').first().getByText('Trade account')).toBeVisible();
  expect(await page.locator('table').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('columns-sales-375.png') });
  await page.goto('/purchases/all');
  await open.click();
  await expect(dialog.getByLabel('Label for Party')).toHaveValue('');
  await expect(dialog.getByRole('switch', { name: 'Show Remaining' })).toBeChecked();
  guard.assertClean();
});

test('restricted Settings lists permitted registers and omits cost fields', async ({ page }) => {
  const guard = attachBrowserErrorGuards(page);
  const { open, dialog } = controls(page);
  const permissions = { supplier_payments: ['view'] };

  await page.route('**/api/session', async route => {
    const session = await (await route.fetch()).json();

    await route.fulfill({ json: { ...session, permissions, isOrgAdmin: false, actorRole: 'clerk', canViewCost: true } });
  });
  await page.goto(settings);
  await expect(open).toHaveCount(2);
  await expect(page.getByRole('region', { name: 'Receipts' })).toHaveCount(0);
  await page.getByRole('region', { name: 'Supplier Payments' }).getByRole('button').click();
  await expect(dialog.getByRole('switch')).toHaveCount(3);
  await expect(dialog.getByRole('switch', { name: 'Show Total Settled' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('region', { name: 'All Purchases' }).getByRole('button').click();
  await expect(dialog.getByRole('switch')).toHaveCount(6);
  await expect(dialog.getByRole('switch', { name: 'Show Remaining' })).toHaveCount(0);
  guard.assertClean();
});

test('hidden purchase amounts cannot be revealed through columns, sort or PDF share actions', async ({ page }) => {
  const guard = attachBrowserErrorGuards(page);
  const { open, dialog } = controls(page);
  const supplier = { supplierName: 'Fixture Supplier', supplierId: crypto.randomUUID(), status: 'approved', currencyCode: 'PKR' };

  await page.route('**/api/purchases/overview**', async route => {
    const data = await (await route.fetch()).json();

    await route.fulfill({ json: {
      ...data, hideCostAndMargin: true, totalBills: 1, totalPayments: 1,
      bills: [{ ...supplier, id: crypto.randomUUID(), docType: 'VI', billNumber: 'VI-A', billDate: data.today, total: 0, balanceDue: 0, paid: 0 }],
      payments: [{ ...supplier, id: crypto.randomUUID(), docType: 'VP', voucherNo: 'VP-A', paymentDate: data.today, totalSettled: 0, whtAmount: 0, cashAmount: 0 }],
    } });
  });

  for (const [path, count] of [['bills', 4], ['payments', 3]] as const) {
    await page.goto('/purchases/' + path);
    const row = page.getByRole('row').filter({ hasText: supplier.supplierName });

    await expect(row).toBeVisible();
    await expect(row.getByRole('button')).toHaveCount(0);
    await expect(row.locator('td')).toHaveCount(count + 1);
    await expect(page.getByRole('columnheader')).toHaveCount(count + 1);
    await open.click();
    await expect(dialog.getByRole('switch')).toHaveCount(count);
    await expect(dialog.getByRole('switch', { name: /Total|WHT|Balance/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
  }

  guard.assertClean();
});
