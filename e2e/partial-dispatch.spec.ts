import { expect, test } from '@playwright/test';
import { assertE2eTenantInvariants, attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

for (const width of [375, 1440]) {
  const theme = width === 375 ? 'dark' : 'light';

  test.describe('Sales Order dispatch at ' + width, () => {
    test.use({ viewport: { width, height: 860 }, colorScheme: theme });

    test('resumes partial quantities, invoices one shipment and then the remainder', async ({ page, request }, info) => {
      const errors = attachBrowserErrorGuards(page);
      const suffix = crypto.randomUUID().slice(0, 8);
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
      const reference = 'Van-' + suffix;
      const shot = async (name: string) => {
        const dialog = page.getByRole('dialog').first().locator('fieldset').first();

        await expect(dialog).toBeVisible();
        expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await page.screenshot({ path: info.outputPath('dispatch-' + name + '-' + width + '.png') });
      };
      const post = async (path: string, data: object) => {
        const result = await request.post('/api/' + path, { data, headers: { 'Idempotency-Key': crypto.randomUUID() } });

        expect(result.status(), await result.text()).toBe(201);

        return await result.json() as Record<string, { id: string }>;
      };

      await enableModulesForE2e(request);
      await page.addInitScript(value => localStorage.setItem('tezaccount-theme', value), theme);
      const { customer } = await post('masters/customers', { businessName: 'Lahore Lights ' + suffix });
      const { product } = await post('masters/products', {
        code: 'WD-' + suffix, name: 'Weatherproof LED strip', salePriceMajor: '1200', purchaseCostMajor: '400',
      });

      await post('inventory/adjustments', { date: today, productId: product.id, direction: 'in', qty: 6, unitCostMajor: '400' });
      await post('sales/pipeline', {
        customerId: customer.id, docType: 'SO', docDate: today, reference, lines: [{ productId: product.id, qty: 6 }],
      });
      await page.goto('/sales/orders?q=' + reference);
      const dispatch = page.getByRole('button', { name: 'Dispatch', exact: true });
      const issue = page.getByRole('dialog', { name: 'Issue Goods Dispatch Note' });
      const qty = issue.getByLabel(/Dispatch quantity for line 1/);
      const confirm = issue.getByRole('button', { name: 'Confirm dispatch' });
      const invoice = page.getByRole('button', { name: 'Invoice dispatched items', exact: true });
      const review = page.getByRole('dialog', { name: 'Invoice dispatched items' });

      await dispatch.press('Enter');
      await expect(qty).toHaveValue('6');

      for (const value of ['', '0', '7', '0.00001', '4'.repeat(320)]) {
        await qty.fill(value);
        await expect(confirm).toBeDisabled();
        await expect(issue.getByRole('alert')).toBeVisible();
      }

      await qty.fill('2');
      await issue.getByLabel('Notes').fill('First delivery');
      await shot('quantity');
      await issue.getByRole('button', { name: 'Drafts' }).click();
      const drafts = page.getByRole('dialog', { name: 'Drafts', exact: true });

      await drafts.getByLabel('Name for saved work').fill(reference);
      await drafts.getByRole('button', { name: 'Save draft' }).click();
      await expect(drafts.getByRole('heading')).toBeHidden();
      await issue.getByRole('button', { name: 'Cancel' }).click();
      await expect(qty).toBeHidden();
      await dispatch.click();
      await issue.getByRole('button', { name: 'Drafts' }).click();
      await drafts.getByRole('listitem').filter({ hasText: reference }).getByText('Resume').click();
      await drafts.getByRole('button', { name: 'Confirm' }).click();
      await expect(qty).toHaveValue('2');
      let requests = 0;

      await page.route('**/api/sales/orders/*/dispatch', async route => {
        requests++;
        await route.fulfill({ response: await route.fetch() });
      });
      await confirm.dblclick();
      await expect(page.getByText('Partly dispatched', { exact: true })).toBeVisible();
      expect(requests).toBe(1);
      await page.reload();
      await dispatch.click();
      await expect(qty).toHaveValue('4');
      await qty.fill('1');
      await confirm.click();
      await expect(page.getByText('Ordered 6 · Dispatched 3 · Invoiced 0')).toBeVisible();
      await page.reload();
      await invoice.click();
      await shot('notes');
      await review.getByRole('button', { name: 'Cancel' }).press('Escape');
      await expect(review.getByRole('heading')).toBeHidden();
      await invoice.click();
      const first = review.getByRole('listitem').filter({ has: page.getByText('2', { exact: true }) });

      await first.getByRole('button').click();
      await expect(page.getByText('Ordered 6 · Dispatched 3 · Invoiced 2')).toBeVisible();
      await dispatch.click();
      await expect(qty).toHaveValue('3');
      await confirm.click();
      await expect(page.getByText('Ordered 6 · Dispatched 6 · Invoiced 2')).toBeVisible();
      await expect(dispatch).toHaveCount(0);
      await invoice.click();
      await review.getByRole('button', { name: 'Invoice all open notes' }).press('Enter');
      await expect(page.getByText('Ordered 6 · Dispatched 6 · Invoiced 6')).toBeVisible();
      await expect(invoice).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Void dispatch' })).toHaveCount(0);
      expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
      await assertE2eTenantInvariants(request, 'partial dispatch ' + width);
      errors.assertClean();
    });
  });
}
