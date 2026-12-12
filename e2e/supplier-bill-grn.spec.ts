import { expect, test, type APIRequestContext } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

async function createStockBill(request: APIRequestContext) {
  const suffix = crypto.randomUUID().slice(0, 8);

  await enableModulesForE2e(request);
  const supplier = await request.post('/api/masters/suppliers', { data: { businessName: 'North Supply ' + suffix } });
  const product = await request.post('/api/masters/products', {
    data: { code: 'FILTER-' + suffix, name: 'Water filter', salePriceMajor: '1600', purchaseCostMajor: '1200' },
  });

  expect(supplier.status(), await supplier.text()).toBe(201);
  expect(product.status(), await product.text()).toBe(201);
  const { supplier: { id: supplierId } } = await supplier.json() as { supplier: { id: string } };
  const { product: { id: productId } } = await product.json() as { product: { id: string } };
  const { today } = await (await request.get('/api/purchases/overview')).json() as { today: string };
  const posted = await request.post('/api/purchases/bills', {
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    data: {
      supplierId, billDate: today, lines: [
        { productId, qty: 1, lotCode: 'BLUE', serialNumber: 'B-' + suffix, unitCostMajor: '1200' },
        { productId, qty: 4, lotCode: 'WHITE', unitCostMajor: '1200' },
      ],
    },
  });

  expect(posted.status(), await posted.text()).toBe(201);
  const { bill } = await posted.json() as { bill: { id: string; billNumber: string } };

  return bill;
}

for (const phone of [false, true]) {
  const device = phone ? 'phone' : 'desktop';

  test.describe('Supplier Bill Goods Receipt Note on ' + device, () => {
    test.use({
      viewport: phone ? { width: 375, height: 812 } : { width: 1440, height: 900 },
      hasTouch: phone, colorScheme: phone ? 'dark' : 'light',
    });

    test('open a stock receipt, download the PDF and return to the same bill', async ({ page, request }, info) => {
      const guard = attachBrowserErrorGuards(page);
      const { billNumber, id } = await createStockBill(request);
      const endpoint = '/api/purchases/bills/' + id + '/goods-receipt/pdf';
      const title = 'Goods Receipt Note · Supplier Bill ' + billNumber;
      const button = page.getByRole('button', { name: title });
      const dialog = page.getByRole('dialog');
      const download = dialog.getByRole('button', { name: 'Download PDF' });
      const writes: string[] = [];

      page.on('request', req => {
        if (req.url().includes('/api/purchases/') && req.method() !== 'GET') {
          writes.push(req.method() + ' ' + req.url());
        }
      });
      await page.goto('/purchases/bills?q=' + encodeURIComponent(billNumber));
      await expect(button).toBeVisible();
      await button.evaluate(node => node.scrollIntoView({ block: 'center', inline: 'nearest' }));
      await expect(button).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath(device + '-bill.png'), animations: 'disabled' });
      const ready = page.waitForResponse(res => res.url().endsWith(endpoint) && res.status() === 200);

      if (phone) {
        await button.tap();
      } else {
        await page.route('**' + endpoint, route => route.fulfill({ status: 404 }), { times: 1 });
        await button.press('Enter');
        await expect(dialog).toContainText('PDF generation failed (404)');
        await expect(download).toBeDisabled();
        await dialog.getByRole('button', { name: 'Retry' }).click();
      }

      const response = await ready;

      expect(response.headers()['content-type']).toBe('application/pdf');
      await expect(dialog).toContainText(title);
      await expect(dialog.getByRole('button', { name: 'Open / Print PDF' })).toBeEnabled();
      await expect(dialog.getByText('80mm Thermal Roll')).toHaveCount(0);
      await expect(download).toBeEnabled();
      await page.screenshot({ path: info.outputPath(device + '-viewer.png'), animations: 'disabled' });
      const saving = page.waitForEvent('download');

      await download.click();
      const saved = await saving;

      expect(saved.suggestedFilename()).toBe('GRNVI-' + billNumber + '.pdf');
      await saved.saveAs(info.outputPath(device + '-grn.pdf'));
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(button).toBeVisible();
      expect(writes).toEqual([]);
      guard.assertClean({ allowHttpStatuses: phone ? [] : [404] });
    });
  });
}
