import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards } from './e2e-helpers.js';

for (const width of [375, 1440]) {
  test('Cheque formats transfer only the layout and import as a draft at ' + width, async ({ page }, info) => {
    const guard = attachBrowserErrorGuards(page);

    await page.setViewportSize({ width, height: 850 });
    await page.emulateMedia({ colorScheme: width === 375 ? 'dark' : 'light' });
    await page.goto('/accounts/cheques');
    const dialog = page.getByRole('dialog');
    const library = page.getByRole('button', { name: 'Cheque Formats' });
    const button = (name: string) => dialog.getByRole('button', { name, exact: true });
    const name = dialog.getByLabel('Format name');
    const chooser = dialog.locator('input[accept*="json"]');

    await library.press('Enter');
    await name.fill('West counter');
    await dialog.getByLabel('Leaf width').fill('184');
    await button('Save format').click();
    const ready = page.waitForEvent('download');

    await button('Download saved format').click();
    const file = await ready;
    const fileText = await readFile(await file.path(), 'utf-8');

    expect(JSON.parse(fileText)).toMatchObject({ name: 'West counter', width: 184 });
    expect(fileText).not.toMatch(/scan|Sample payee|chequeNumber|amountMinor|data:image/i);
    await page.screenshot({ animations: 'disabled', path: info.outputPath('admin-formats-' + width + '.png') });
    await chooser.setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{') });
    await expect(page.getByText(/Choose a valid cheque format/)).toBeVisible();
    await expect(name).toHaveValue('West counter');
    await chooser.setInputFiles(await file.path());
    await expect(name).toHaveValue('');
    await expect(dialog.getByLabel('Leaf width')).toHaveValue('184');
    await expect(button('Save format')).toBeDisabled();
    await name.fill('East counter');
    await button('Save format').click();
    await button('Remove format').click();
    await button('Cancel').click();
    await expect(name).toHaveValue('East counter');
    await button('Remove format').click();
    await button('Confirm removal').click();
    await expect(name).toHaveValue('');
    await page.keyboard.press('Escape');
    await page.reload();
    await library.click();
    await button('Open format').click();
    await expect(page.getByRole('option', { name: /West counter/ })).toBeVisible();
    await expect(page.getByRole('option', { name: /East counter/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    guard.assertClean();
  });
}

test('Dashboard and cheque editors preserve a newer choice from a second tab', async ({ page, context }) => {
  const other = await context.newPage();
  const first = attachBrowserErrorGuards(page);
  const second = attachBrowserErrorGuards(other);
  const dialog = page.getByRole('dialog');
  const otherDialog = other.getByRole('dialog');

  await page.goto('/');
  await page.getByRole('button', { name: 'New view' }).click();
  await dialog.getByLabel('View name').fill('Desk');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Edit view' }).click();
  await dialog.getByLabel('View name').fill('Outdated');
  await other.goto('/');
  await other.getByRole('button', { name: 'Edit view' }).click();
  await otherDialog.getByLabel('View name').fill('Current');
  await otherDialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText('another tab');
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Dashboard view', { exact: true })).toContainText('Current');

  for (const tab of [page, other]) {
    await tab.goto('/accounts/cheques');
    await tab.getByRole('button', { name: 'Cheque Formats' }).click();
    await tab.getByRole('dialog').getByLabel('Format name').fill(tab === page ? 'Overwrite' : 'Saved in other tab');
  }

  await otherDialog.getByRole('button', { name: 'Save format' }).click();
  await expect(otherDialog.getByRole('button', { name: 'Update format' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Save format' }).click();
  await expect(page.getByText(/Saved formats changed/)).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Cheque Formats' }).click();
  await dialog.getByRole('button', { name: 'Open format' }).click();
  await expect(page.getByRole('option', { name: /Saved in other tab/ })).toBeVisible();
  await expect(page.getByRole('option', { name: /Overwrite/ })).toHaveCount(0);
  first.assertClean();
  second.assertClean();
});
