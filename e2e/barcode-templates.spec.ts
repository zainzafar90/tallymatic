import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards } from './e2e-helpers.js';

for (const width of [1440, 375]) {
  test('saved barcode layout at ' + width, async ({ page }, info) => {
    const guard = attachBrowserErrorGuards(page);
    const name = 'Shelf ' + width;
    const roll = width === 375;

    await page.setViewportSize({ width, height: roll ? 812 : 900 });
    await page.emulateMedia({ colorScheme: roll ? 'dark' : 'light' });

    if (roll) {
      await page.goto('/inventory/barcodes');
      await page.getByRole('button', { name: 'New Barcode Template' }).click();
    } else {
      await page.goto('/settings');
      await page.getByRole('link', { name: 'Barcode templates' }).click();
    }

    const editor = page.getByRole('dialog', { name: 'Barcode Template' });
    const picker = page.getByLabel('Printing Template', { exact: true });
    const save = editor.getByRole('button', { name: 'Save Template' });

    await editor.getByLabel('Template name').fill(name);
    await editor.getByLabel('Padding').fill('20');
    await expect(save).toBeDisabled();
    await expect(editor.getByRole('alert')).toBeVisible();
    await editor.getByLabel('Padding').fill('2');
    await editor.getByLabel('Paper type and size').click();
    await page.getByRole('option', { name: roll ? /Roll/ : /Letter/ }).click();

    if (roll) {
      await editor.getByLabel('Label width').fill('63.5');
      await editor.getByLabel('Label height').fill('38.1');
      await expect(editor.getByLabel('Columns')).toHaveCount(0);
    } else {
      await editor.getByLabel('Top margin').fill('30');
      await editor.getByRole('switch', { name: 'Show barcode text' }).click();
    }

    await expect(editor).toContainText('Labels per page · ' + (roll ? 1 : 15));
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(save).toBeInViewport();
    await page.screenshot({ animations: 'disabled', path: info.outputPath('template.png') });
    await save.click();
    await expect(picker).toContainText(name);
    await page.reload();
    await expect(picker).toContainText(name);
    const id = new URL(page.url()).searchParams.get('barcodeTemplate');

    expect(id).toBeTruthy();
    await picker.click();
    await page.getByRole('option', { name: /Standard A4/ }).click();
    await expect(picker).toContainText('Standard A4');
    await picker.click();
    await page.getByRole('option', { name, exact: true }).click();
    await page.getByRole('button', { name: 'Edit Template' }).click();
    await expect(editor.getByLabel('Template name')).toHaveValue(name);
    await editor.getByLabel('Template name').fill(name + ' edited');
    await save.click();
    await expect(picker).toContainText(name + ' edited');

    const pdf = page.waitForResponse(r => r.url().includes('/api/inventory/labels/pdf'));

    await page.getByRole('button', { name: 'Print Labels (PDF)' }).click();
    const response = await pdf;

    expect(response.status()).toBe(200);
    expect(new URL(response.url()).searchParams.get('barcodeTemplate')).toBe(id);
    const download = page.waitForEvent('download');

    await page.getByRole('button', { name: 'Download PDF' }).click();
    const data = await readFile(await (await download).path());

    expect(data.toString('latin1')).toContain(roll ? '/MediaBox [0 0 180 108]' : '/MediaBox [0 0 612 792]');
    await page.getByRole('button', { name: 'Close dialog' }).click();
    await page.getByRole('button', { name: 'Edit Template' }).click();
    await editor.getByRole('button', { name: 'Delete', exact: true }).click();
    await editor.getByRole('button', { name: 'Confirm delete' }).click();
    await expect(picker).toContainText('Standard A4');
    await expect(page.getByRole('button', { name: 'Edit Template' })).toHaveCount(0);
    guard.assertClean();
  });
}
