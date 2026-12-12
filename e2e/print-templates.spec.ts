import { readFile } from 'node:fs/promises';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

const settings = '/api/settings/smart';

async function fixture(request: APIRequestContext) {
  const suffix = crypto.randomUUID().slice(0, 8);

  await enableModulesForE2e(request);
  const { preferences } = await (await request.get(settings)).json();
  const { today } = await (await request.get('/api/purchases/overview')).json();
  const post = async (path: string, data: object) => {
    const response = await request.post('/api/' + path, { data, headers: { 'Idempotency-Key': crypto.randomUUID() } });

    expect(response.status(), await response.text()).toBe(201);

    return response.json();
  };
  const { supplier } = await post('masters/suppliers', { businessName: 'Supply ' + suffix });
  const { product } = await post('masters/products', {
    code: 'INK-' + suffix, name: 'Printer ink', salePriceMajor: '100', purchaseCostMajor: '50',
  });
  const { bill } = await post('purchases/bills', {
    supplierId: supplier.id, billDate: today, lines: [{ productId: product.id, qty: 2, unitCostMajor: '50' }],
  });
  const setTemplates = async (printTemplates: unknown[]) => {
    const result = await request.put(settings, { data: { preferences: { printTemplates } } });

    expect(result.status(), await result.text()).toBe(200);
  };

  return { bill, product, today, post, setTemplates, restore: () => setTemplates(preferences.printTemplates ?? []) };
}

test('name, edit, choose and archive an 80 mm Supplier Bill template without replacing existing defaults', async ({ page, request }, info) => {
  const guard = attachBrowserErrorGuards(page);
  const { bill, setTemplates, restore } = await fixture(request);
  const dialog = page.getByRole('dialog');
  const select = async (name: string, value: string) => {
    await dialog.getByRole('button', { name, exact: true }).click();
    await page.getByRole('option', { name: value, exact: true }).click();
  };
  const editor = async () => {
    await page.goto('/settings?settingsTab=features');
    await page.getByRole('button', { name: 'Document print templates' }).click();
    await select('Document type', 'Supplier Bill');
  };
  const save = async (name: string) => {
    const updated = page.waitForResponse(r => r.url().endsWith(settings) && r.request().method() === 'PUT');

    await dialog.getByRole('button', { name, exact: true }).click();
    expect((await updated).status()).toBe(200);
  };
  const preview = async () => {
    await page.goto('/purchases/bills?q=' + bill.billNumber);
    await page.getByRole('row').filter({ hasText: bill.billNumber }).getByRole('button', { name: 'PDF', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Download PDF' })).toBeEnabled();

    if (await page.evaluate(() => navigator.pdfViewerEnabled === false)) {
      await expect(dialog.locator('iframe')).toHaveCount(0);
      await expect(dialog).toContainText('cannot show a PDF preview');
    } else {
      await expect(dialog.locator('iframe')).toBeVisible();
    }
  };
  const checkDownload = async (suffix: string, width: string) => {
    const pending = page.waitForEvent('download');

    await dialog.getByRole('button', { name: 'Download PDF' }).click();
    const file = await pending;

    expect(file.suggestedFilename()).toBe(bill.billNumber + suffix + '.pdf');
    expect((await readFile(await file.path())).toString('latin1')).toContain('/MediaBox [0 0 ' + width);
  };

  try {
    await setTemplates([]);
    await editor();
    await dialog.getByLabel('Template name').fill('Office');
    await select('Style', '80 mm thermal');
    await dialog.getByRole('switch', { name: 'Default' }).click();
    await save('Save template');
    await dialog.getByRole('button', { name: 'Edit' }).click();
    await dialog.getByLabel('Template name').fill('Counter');
    await save('Save changes');
    await expect(dialog.getByText('Counter', { exact: true })).toBeVisible();
    await dialog.getByLabel('Template name').fill('counter');
    await dialog.getByRole('button', { name: 'Save template' }).click();
    await expect(dialog.getByRole('alert')).toContainText('unique');
    await dialog.getByLabel('Template name').fill('Office');
    await save('Save template');
    await page.screenshot({ path: info.outputPath('templates-desktop.png'), animations: 'disabled' });
    await preview();
    await expect(dialog.getByRole('button', { name: '80mm Thermal Roll' })).toHaveAttribute('aria-pressed', 'true');
    await checkDownload(' - Counter', '226.77');
    await dialog.getByRole('button', { name: 'A4 Vector PDF' }).click();
    await checkDownload('', '595.28');
    await dialog.getByRole('button', { name: 'Print template' }).click();
    await page.getByRole('option').filter({ hasText: 'Office' }).click();
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Print template' })).toContainText('Office');
    await checkDownload(' - Office', '595.28');
    await preview();
    await checkDownload(' - Counter', '226.77');
    await editor();
    await dialog.getByRole('listitem').filter({ hasText: 'Counter' }).getByRole('button', { name: 'Archive' }).click();
    await expect(dialog.getByRole('button', { name: 'Restore' })).toBeEnabled();
    await preview();
    await checkDownload('', '595.28');
    await dialog.getByRole('button', { name: 'Print template' }).click();
    await expect(page.getByRole('option').filter({ hasText: 'Counter' })).toHaveCount(0);
    guard.assertClean();
  } finally {
    await restore();
  }
});

test.describe('Invoice print styles on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, colorScheme: 'dark' });

  test('an explicit invoice style overrides the named default and Delivery Note stays separate', async ({ page, request }, info) => {
    const guard = attachBrowserErrorGuards(page);
    const { product, today, post, setTemplates, restore } = await fixture(request);
    const { customer } = await post('masters/customers', { businessName: 'Dealer ' + crypto.randomUUID().slice(0, 8) });
    const invoice = await post('sales/invoices', { customerId: customer.id, invoiceDate: today, lines: [{ productId: product.id, qty: 1 }] });
    const template = (name: string, type: string, style: string) => ({ name, type, style, id: crypto.randomUUID(), active: true, isDefault: true });

    try {
      await setTemplates([template('Bilingual', 'SI', 'urdu'), template('Warehouse', 'GDNSI', 'delivery_note')]);
      await page.goto('/sales/invoices?q=' + invoice.invoiceNumber);
      const row = page.getByRole('row').filter({ hasText: invoice.invoiceNumber });
      const dialog = page.getByRole('dialog');

      await row.getByRole('button', { name: 'Print', exact: true }).tap();
      await expect(dialog.getByRole('button', { name: 'Print template' })).toContainText('Bilingual');
      await expect(dialog.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
      await page.screenshot({ path: info.outputPath('templates-phone.png'), animations: 'disabled' });
      await dialog.getByRole('button', { name: 'Delivery Note' }).tap();
      await expect(dialog.getByRole('button', { name: 'Print template' })).toContainText('Warehouse');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await row.getByRole('button', { name: 'Actions' }).tap();
      const a4 = page.waitForResponse(r => r.url().endsWith('/pdf?template=a4'));

      await page.getByRole('menuitem', { name: 'Print A4 English' }).tap();
      expect((await a4).status()).toBe(200);
      await expect(dialog.getByRole('button', { name: 'Print template' })).toContainText('Standard copy');
      guard.assertClean();
    } finally {
      await restore();
    }
  });
});
