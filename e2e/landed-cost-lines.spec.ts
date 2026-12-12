import { expect, test, type APIRequestContext } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

async function shipment(request: APIRequestContext) {
  const suffix = crypto.randomUUID().slice(0, 8);
  const shipmentRef = 'SHIP-' + suffix;
  const lcNumber = 'LC-' + suffix.toUpperCase();

  await enableModulesForE2e(request);
  const supplier = await request.post('/api/masters/suppliers', { data: { businessName: 'Coastal Goods ' + suffix } });
  const product = await request.post('/api/masters/products', {
    data: { code: 'RELAY-' + suffix, name: 'Relay', salePriceMajor: '400', purchaseCostMajor: '100' },
  });
  const { supplier: { id: supplierId } } = await supplier.json() as { supplier: { id: string } };
  const { product: { id: productId } } = await product.json() as { product: { id: string } };
  const { today } = await (await request.get('/api/manufacturing/overview')).json() as { today: string };
  const post = (path: string, data: object) => request.post('/api/' + path, {
    headers: { 'Idempotency-Key': crypto.randomUUID() }, data,
  });
  const bill = await post('purchases/bills', {
    supplierId, billDate: today, shipmentRef,
    lines: ['BLUE', 'WHITE'].map((lotCode, i) => ({ productId, lotCode, qty: i + 1, unitCostMajor: '100' })),
  });

  expect(bill.status(), await bill.text()).toBe(201);
  const lc = await post('manufacturing/lcs', {
    supplierId, lcNumber, shipmentRef, openDate: today, maturityDate: today, amountMajor: '100', currencyCode: 'USD', exchangeRate: '275',
  });

  expect(lc.status(), await lc.text()).toBe(201);

  return { shipmentRef, lcNumber };
}

for (const exact of [true, false]) {
  const device = exact ? 'desktop' : 'phone';

  test.describe('Landed Cost layers on ' + device, () => {
    test.use({
      viewport: exact ? { width: 1440, height: 900 } : { width: 375, height: 812 },
      hasTouch: !exact, colorScheme: exact ? 'light' : 'dark',
    });

    test('allocate two Stock Lots in one voucher', async ({ page, request }, info) => {
      const guard = attachBrowserErrorGuards(page);
      const { shipmentRef, lcNumber } = await shipment(request);
      const reference = 'Duty-' + shipmentRef;

      await page.goto('/inventory/manufacturing');
      await page.getByRole('button', { name: 'Add Import Cost' }).click();
      const dialog = page.getByRole('dialog');
      const submit = dialog.getByRole('button', { name: 'Post LND Voucher' });
      const shipmentField = dialog.getByLabel(/Shipment Ref/);
      const choose = async (label: string, value: string) => {
        await dialog.getByRole('combobox', { name: label }).fill(value);
        await page.getByRole('option').filter({ hasText: value }).click();
      };

      await dialog.getByLabel(/Bill of Lading/).fill(reference);
      await shipmentField.fill(shipmentRef);
      await dialog.getByLabel(/Total freight/).fill('10.03');

      if (exact) {
        await choose('Letter of Credit', lcNumber);
      }

      await dialog.getByRole('button', { name: 'Allocation Basis' }).click();
      await page.getByRole('option', { name: exact ? 'Exact amount per layer' : 'Pro-rata by Quantity' }).click();
      await choose('Target Cost Layer 1', 'BLUE');
      await dialog.getByRole('button', { name: 'Add layer' }).click();
      await expect(submit).toBeDisabled();
      await dialog.getByRole('combobox', { name: 'Target Cost Layer 2' }).fill('BLUE');
      await expect(page.getByRole('option').filter({ hasText: 'BLUE' })).toHaveCount(0);
      await choose('Target Cost Layer 2', 'WHITE');

      if (exact) {
        await dialog.getByLabel(/Charge 1/).fill('2.01');
        await dialog.getByLabel(/Charge 2/).fill('8.03');
        await expect(submit).toBeDisabled();
        await expect(dialog).toContainText('Allocated PKR 10.04 of PKR 10.03');
        await dialog.getByLabel(/Charge 2/).fill('8.02');
      }

      await expect(submit).toBeEnabled();
      await shipmentField.fill('Nonexistent shipment');
      await expect(submit).toBeDisabled();
      await expect(dialog).toContainText('No eligible layers');
      await shipmentField.fill(shipmentRef);
      await expect(submit).toBeEnabled();
      await submit.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('landed-' + device + '.png'), animations: 'disabled' });
      const endpoint = '/api/manufacturing/landed-costs';
      const requests: string[] = [];

      page.on('request', req => {
        if (req.url().endsWith(endpoint)) {
          requests.push(req.headers()['idempotency-key'] + ' ' + req.postData());
        }
      });

      if (exact) {
        await page.route('**' + endpoint, async route => {
          const committed = await route.fetch();

          expect(committed.status()).toBe(201);
          await route.fulfill({ status: 201, contentType: 'application/json', body: '{' });
        }, { times: 1 });
        await submit.click();
        await expect(dialog).toContainText('result is unconfirmed');
        await expect(shipmentField).toBeDisabled();
        await dialog.getByRole('button', { name: 'Retry' }).click();
      } else {
        await submit.tap();
      }

      await expect(dialog).toBeHidden();
      const row = page.getByRole('row').filter({ hasText: reference });

      await expect(row).toHaveCount(1);
      await expect(row).toContainText('2 layers');
      await expect(row).toContainText('10.03');

      if (exact) {
        expect(requests).toHaveLength(2);
        expect(requests[1]).toBe(requests[0]);
        await expect(row).toContainText(lcNumber);
      } else {
        expect(requests).toHaveLength(1);
        await expect(row).not.toContainText(lcNumber);
        await expect(row).toContainText('by_qty');
      }

      guard.assertClean();
    });
  });
}
