import { readFile } from 'node:fs/promises';
import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import { attachBrowserErrorGuards } from './e2e-helpers.js';

const settings = '/api/settings/smart';

async function createRecord(request: APIRequestContext, name: string, data: object) {
  const saved = await request.post('/api/masters/' + name + 's', { data, headers: { 'Idempotency-Key': crypto.randomUUID() } });

  expect(saved.status(), await saved.text()).toBe(201);

  return (await saved.json())[name].id as string;
}

async function printCard(page: Page, path: string, entity: string, code: string, id: string, template: string) {
  await page.goto(path + '?q=' + encodeURIComponent(code));
  const button = page.getByRole('button', { name: 'Print card ' + code, exact: true });

  await expect(button).toBeInViewport();
  await page.screenshot({ path: test.info().outputPath('cards-' + entity + '-list.png'), animations: 'disabled' });
  const pdf = page.waitForResponse(r => r.url().endsWith('/api/masters/' + entity + '/' + id + '/card.pdf?template=' + template));

  await button.click();
  expect((await pdf).status()).toBe(200);
  const dialog = page.getByRole('dialog');

  await expect(dialog.getByRole('heading')).toContainText(code);
  await expect(dialog.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
  await expect(dialog.getByRole('button', { name: 'WhatsApp' })).toHaveCount(0);

  return dialog;
}

async function download(page: Page, info: TestInfo, name: string, filename: string, width: string) {
  const pending = page.waitForEvent('download');

  await page.getByRole('dialog').getByRole('button', { name: 'Download PDF' }).click();
  const file = await pending;

  expect(file.suggestedFilename()).toBe(filename + '.pdf');
  await file.saveAs(info.outputPath(name + '.pdf'));
  expect((await readFile(await file.path())).toString('latin1')).toContain('/MediaBox [0 0 ' + width);
}

test('Customer card uses the named default and a one-copy A4 override', async ({ page, request }, info) => {
  const guard = attachBrowserErrorGuards(page);
  const { preferences } = await (await request.get(settings)).json();
  const save = async (printTemplates: object[]) => {
    const response = await request.put(settings, { data: { preferences: { printTemplates } } });

    expect(response.status()).toBe(200);
  };
  const code = 'C-' + crypto.randomUUID().slice(0, 5).toUpperCase();
  const id = await createRecord(request, 'customer', { accountNumber: code, businessName: 'Amber Electrical Supply' });
  const dialog = page.getByRole('dialog');

  try {
    await save([]);
    await page.goto('/settings?settingsTab=features');
    await page.getByRole('button', { name: 'Document print templates' }).click();
    await dialog.getByRole('button', { name: 'Document type' }).click();
    await page.getByRole('option', { name: 'Customer card', exact: true }).click();
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await dialog.getByLabel('Template name').fill('Front desk');
    await dialog.getByRole('button', { name: 'Style', exact: true }).click();
    await page.getByRole('option', { name: '80 mm thermal' }).click();
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await dialog.getByRole('switch', { name: 'Default' }).click();
    await dialog.getByRole('button', { name: 'Save template' }).click();
    await expect(dialog.getByRole('listitem')).toContainText('Front desk');
    await page.screenshot({ path: info.outputPath('cards-settings.png'), animations: 'disabled' });

    await printCard(page, '/sales/customers', 'customers', code, id, 'mini80mm');
    await expect(dialog.getByRole('button', { name: 'Print template' })).toContainText('Front desk');
    await download(page, info, 'cards-customer-thermal', 'CUS-' + code + ' - Front desk', '226.77');
    const a4 = page.waitForResponse(r => r.url().endsWith('/card.pdf?template=a4'));

    await dialog.getByRole('button', { name: 'A4 Vector PDF' }).click();
    expect((await a4).status()).toBe(200);
    await download(page, info, 'cards-customer', 'CUS-' + code, '595.28');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.getByRole('button', { name: 'Print card ' + code }).click();
    await expect(dialog.getByRole('button', { name: '80mm Thermal Roll' })).toHaveAttribute('aria-pressed', 'true');
    guard.assertClean();
  } finally {
    await save(preferences.printTemplates ?? []);
  }
});

test.describe('Cards on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, colorScheme: 'dark' });

  test('Supplier and Product cards use their own records and printable paper', async ({ page, request }, info) => {
    const guard = attachBrowserErrorGuards(page);
    const suffix = crypto.randomUUID().slice(0, 5).toUpperCase();
    const supplierCode = 'S-' + suffix;
    const productCode = 'P-' + suffix;
    const supplierId = await createRecord(request, 'supplier', { accountNumber: supplierCode, businessName: 'River Power Services' });
    const productId = await createRecord(request, 'product', {
      code: productCode, name: 'Copper cable 2.5 mm', sku: 'CC-250', salePriceMajor: '40', purchaseCostMajor: '20',
    });

    await printCard(page, '/purchases/suppliers', 'suppliers', supplierCode, supplierId, 'a4');
    await download(page, info, 'cards-supplier', 'SUP-' + supplierCode, '595.28');
    const dialog = await printCard(page, '/inventory/products', 'products', productCode, productId, 'a4');
    const thermal = page.waitForResponse(r => r.url().endsWith('/card.pdf?template=mini80mm'));

    await dialog.getByRole('button', { name: '80mm Thermal Roll' }).tap();
    expect((await thermal).status()).toBe(200);
    await download(page, info, 'cards-product', 'PRD-' + productCode, '226.77');
    await dialog.getByRole('button', { name: 'Close dialog' }).tap();
    await expect(dialog).toBeHidden();
    guard.assertClean();
  });
});
