import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { DEFAULT_BARCODE_SHEET } from '../packages/shared/src/barcode-templates.js';
import { attachBrowserErrorGuards } from './e2e-helpers.js';

const url = '/api/settings/smart';

async function templates(request: APIRequestContext, key: 'printTemplates' | 'barcodeTemplates') {
  const { preferences } = await (await request.get(url)).json();
  const replace = async (rows: object[]) => {
    const result = await request.put(url, { data: { preferences: { [key]: rows } } });

    expect(result.status(), await result.text()).toBe(200);
  };

  return { replace, restore: () => replace(preferences[key] ?? []) };
}

async function expectConflict(page: Page, button: string, expectedTemplates: object) {
  const dialog = page.getByRole('dialog');
  const saved = page.waitForResponse(r => r.url().endsWith(url) && r.request().method() === 'PUT');
  const refreshed = page.waitForResponse(r => r.url().endsWith(url) && r.request().method() === 'GET');

  await dialog.getByRole('button', { name: button, exact: true }).click();
  const response = await saved;

  expect(response.request().postDataJSON().expectedTemplates).toEqual(expectedTemplates);
  expect(response.status()).toBe(409);
  expect((await refreshed).status()).toBe(200);
  await expect(dialog.getByRole('alert')).toContainText('Your changes were not saved');
  await expect(dialog.getByRole('alert')).toBeInViewport();
  await expect(dialog.getByRole('button', { name: button, exact: true })).toBeDisabled();
}

test('a competing document template is preserved and visible when the editor reopens', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const { replace, restore } = await templates(request, 'printTemplates');
  const open = page.getByRole('button', { name: 'Document print templates' });
  const dialog = page.getByRole('dialog');

  try {
    await replace([]);
    await page.goto('/settings?settingsTab=features');
    await open.click();
    await dialog.getByLabel('Template name').fill('Unsaved draft');
    await replace([{ id: crypto.randomUUID(), type: 'SI', style: 'mini', name: 'New counter', active: true, isDefault: true }]);
    await expectConflict(page, 'Save template', { printTemplates: [] });
    await expect(dialog.getByLabel('Template name')).toHaveValue('Unsaved draft');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await open.click();
    await expect(dialog.getByText('New counter', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    guard.assertClean({ allowHttpStatuses: [409] });
  } finally {
    await restore();
  }
});

test('phone barcode deletion refuses to remove a layout edited by someone else', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const { replace, restore } = await templates(request, 'barcodeTemplates');
  const layout = { ...DEFAULT_BARCODE_SHEET, id: crypto.randomUUID(), name: 'Shelf' };
  const open = page.getByRole('button', { name: 'Edit Template' });
  const dialog = page.getByRole('dialog');

  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await replace([layout]);
    await page.goto('/inventory/barcodes?barcodeTemplate=' + layout.id);
    await open.click();
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await replace([{ ...layout, name: 'Shelf revised' }]);
    await expectConflict(page, 'Confirm delete', { barcodeTemplates: [layout] });
    await dialog.getByRole('button', { name: 'Close dialog' }).click();
    await open.click();
    await expect(dialog.getByLabel('Template name')).toHaveValue('Shelf revised');
    await expect(dialog.getByRole('button', { name: 'Delete', exact: true })).toBeEnabled();
    guard.assertClean({ allowHttpStatuses: [409] });
  } finally {
    await restore();
  }
});
