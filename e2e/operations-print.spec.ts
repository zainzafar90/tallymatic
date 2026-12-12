import { readFile } from 'node:fs/promises';
import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import { inventoryCostLayers, withTenantTx } from '../packages/db/src/index.js';
import { attachBrowserErrorGuards, enableModulesForE2e, getActiveOrgId, getE2eAppDb } from './e2e-helpers.js';

async function documents(request: APIRequestContext) {
  const suffix = crypto.randomUUID().slice(0, 7).toUpperCase();
  const assetCode = 'FA-' + suffix;
  const shipmentRef = 'SHIP-' + suffix;
  const lcNumber = 'LC-' + suffix;

  await enableModulesForE2e(request);
  const supplier = await request.post('/api/masters/suppliers', { data: { businessName: 'Coastal Goods ' + suffix } });
  const product = await request.post('/api/masters/products', {
    data: { code: 'MOTOR-' + suffix, name: 'Motor', salePriceMajor: '400', purchaseCostMajor: '100' },
  });
  const { supplier: { id: supplierId } } = await supplier.json() as { supplier: { id: string } };
  const { product: { id: productId } } = await product.json() as { product: { id: string } };
  const { today } = await (await request.get('/api/manufacturing/overview')).json() as { today: string };

  async function post(path: string, data: object) {
    const res = await request.post('/api/' + path, {
      headers: { 'Idempotency-Key': crypto.randomUUID() }, data,
    });

    expect(res.status(), await res.text()).toBe(201);

    return res;
  }

  await post('fixed-assets', {
    assetCode, name: 'Warehouse cooling', acquisitionDate: today, costMajor: '29300.21',
    usefulLifeMonths: 24, depreciationMethod: 'slm', capitalizeInLedger: false,
  });
  await post('purchases/bills', {
    supplierId, billDate: today, shipmentRef, lines: [{ productId, lotCode: suffix, qty: 2, unitCostMajor: '100' }],
  });
  const opened = await post('manufacturing/lcs', {
    supplierId, lcNumber, shipmentRef, openDate: today, maturityDate: today, amountMajor: '100.123', currencyCode: 'KWD', exchangeRate: '275',
  });
  const { lc } = await opened.json() as { lc: { id: string } };
  const layers = await withTenantTx(getE2eAppDb(), await getActiveOrgId(request), tx => tx.select({
    id: inventoryCostLayers.id, product: inventoryCostLayers.productId,
  }).from(inventoryCostLayers));
  const saved = await post('manufacturing/landed-costs', {
    reference: 'Freight', date: today, shipmentRef, lcId: lc.id, allocationMethod: 'by_qty', totalChargesMajor: '20.57',
    targetCostLayerIds: layers.filter(row => row.product === productId).map(row => row.id),
  });
  const { landedCost } = await saved.json() as { landedCost: { voucherNo: string } };

  return { lcNumber, shipmentRef, assetCode, voucherNo: landedCost.voucherNo };
}

async function preview(page: Page, info: TestInfo, number: string, name: string) {
  const dialog = page.getByRole('dialog');
  const button = page.getByRole('button', { name: 'Print ' + number, exact: true });

  await button.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('heading')).toContainText(number);
  await dialog.getByRole('button', { name: '80mm Thermal Roll' }).click();
  const download = page.waitForEvent('download');

  await dialog.getByRole('button', { name: 'Download PDF' }).click();
  const file = await download;

  await file.saveAs(info.outputPath(name + '.pdf'));
  expect((await readFile(await file.path())).toString('latin1')).toContain('/MediaBox [0 0 226.77 ');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
}

for (const width of [375, 1440]) {
  test('Shipment Documents and Fixed Asset print controls at ' + width, async ({ page, request }, info) => {
    const guard = attachBrowserErrorGuards(page);
    const { lcNumber, voucherNo, assetCode, shipmentRef } = await documents(request);

    await page.setViewportSize({ width, height: 850 });
    await page.emulateMedia({ colorScheme: width === 375 ? 'dark' : 'light' });
    await page.goto('/accounts/fixed-assets');
    await preview(page, info, assetCode, 'admin-asset');
    await page.goto('/inventory/manufacturing');
    const row = page.getByRole('row').filter({ hasText: lcNumber }).filter({ has: page.getByRole('button', { name: 'Settle', exact: true }) });

    await expect(row).toContainText('KWD 100.123');
    await row.getByRole('button', { name: 'Settle', exact: true }).click();
    const dialog = page.getByRole('dialog');

    await expect(dialog.getByLabel('Settlement Rate (1 KWD = PKR)')).toBeVisible();
    await expect(dialog).toContainText('KWD 100.123');
    await page.screenshot({ path: info.outputPath('lc-settlement-' + width + '.png'), animations: 'disabled' });
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Shipment Documents', exact: true }).click();
    const search = page.getByLabel('Search documents');

    await search.fill('Z'.repeat(300));
    await expect(search).toHaveValue('Z'.repeat(120));
    await expect(page.getByText('No matching documents')).toBeVisible();
    await search.fill(shipmentRef);
    await expect(page.getByText(lcNumber, { exact: true })).toBeVisible();
    await page.reload();
    await expect(search).toHaveValue(shipmentRef);
    await preview(page, info, lcNumber, 'admin-lc');
    await page.getByRole('button', { name: 'Document type' }).click();
    await page.getByRole('option', { name: 'Landed Cost voucher' }).click();
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(page.getByText(voucherNo, { exact: true })).toBeVisible();
    await expect(page.getByText(lcNumber, { exact: true })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('admin-documents-' + width + '.png'), animations: 'disabled' });
    await preview(page, info, voucherNo, 'admin-landed');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    guard.assertClean();
  });
}
