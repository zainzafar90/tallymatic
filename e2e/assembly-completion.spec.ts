import { expect, test } from '@playwright/test';
import type { ManufacturingOverviewDto } from '../apps/web/src/features/manufacturing/manufacturing.api';
import { assertE2eTenantInvariants, attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

for (const width of [375, 1440]) {
  const theme = width === 375 ? 'dark' : 'light';

  test.describe('Finish Assembly at ' + width, () => {
    test.use({ viewport: { width, height: 860 }, colorScheme: theme });

    test('completes a job with wastage only once after a lost acknowledgement', async ({ page, request }, info) => {
      const errors = attachBrowserErrorGuards(page);
      const suffix = crypto.randomUUID().slice(0, 8);
      const post = async (path: string, data: object) => {
        const result = await request.post('/api/' + path, { data, headers: { 'Idempotency-Key': crypto.randomUUID() } });

        expect(result.status(), await result.text()).toBe(201);

        return await result.json() as Record<string, { id: string }>;
      };
      const overview = async () => (await request.get('/api/manufacturing/overview')).json() as Promise<ManufacturingOverviewDto>;

      await enableModulesForE2e(request);
      await page.addInitScript(value => localStorage.setItem('tezaccount-theme', value), theme);
      const { today, warehouses } = await overview();
      const code = 'FAN-' + suffix.toUpperCase();
      const lotCode = 'BLUE-' + suffix;
      const notes = 'Checked final output';
      const product = async (name: string, prefix: string) => (await post('masters/products', {
        name, code: prefix + suffix, salePriceMajor: '1200', purchaseCostMajor: '20',
      })).product.id;
      const raw = await product('Motor', 'MTR-');
      const finished = await product('Table fan', 'TBL-');

      await post('inventory/adjustments', {
        date: today, warehouseId: warehouses[0]?.id, productId: raw, direction: 'in', qty: 10, unitCostMajor: '20',
      });
      await post('manufacturing/boms', { code, name: 'Table fan assembly', finishedProductId: finished, components: [{ productId: raw, qtyPerBatch: 1 }] });
      await page.goto('/inventory/manufacturing');
      await page.getByRole('button', { name: 'Run Assembly' }).press('Enter');
      const dialog = page.getByRole('dialog');
      const recipe = dialog.getByRole('combobox', { name: 'BOM Recipe' });
      const postJob = dialog.getByRole('button', { name: 'Post ASM Job' });

      await recipe.fill(code);
      await page.getByRole('option').filter({ hasText: code }).click();
      await expect(dialog.getByLabel('Completion date')).toContainText(today.split('-').reverse().join('-'));
      await dialog.getByLabel('Qty to Produce').fill('2');
      await dialog.getByLabel('Actual wastage qty').fill('1');
      await dialog.getByLabel('Finished lot code').fill(lotCode);
      await dialog.getByLabel('Job notes').fill(notes);
      expect(await dialog.locator('form').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath('assembly-finish-' + width + '.png') });

      const keys: Array<string | undefined> = [];

      await page.route('**/api/manufacturing/assembly-jobs', async route => {
        keys.push(route.request().headers()['idempotency-key']);
        const response = await route.fetch();

        expect(response.status(), await response.text()).toBe(201);

        if (keys.length === 1) {
          await route.fulfill({ status: 409, json: { error: 'Retry this job' } });

          return;
        }

        await route.fulfill({ response });
      });
      await dialog.getByLabel('Job notes').press('Control+Enter');
      await expect.poll(() => keys.length).toBe(1);
      await expect(postJob).toBeEnabled();
      await postJob.click();
      await expect(dialog.getByRole('heading')).toBeHidden();
      expect(keys[0]).toBeTruthy();
      expect(keys).toEqual([keys[0], keys[0]]);
      const row = page.getByRole('row').filter({ hasText: lotCode });

      await expect(row).toContainText('Wastage 1');
      await expect(row).toContainText(notes);
      expect((await overview()).assemblyJobs.filter(job => job.lotCode === lotCode)).toMatchObject([
        { bomCode: code, jobDate: today, actualWastageQty: 1, qtyProduced: 2, notes },
      ]);
      await page.route('**/api/manufacturing/overview', async route => {
        const response = await route.fetch();
        const data = await response.json() as ManufacturingOverviewDto;

        await route.fulfill({ response, json: { ...data, hideCostAndMargin: true } });
      });
      await page.reload();
      await expect(row.getByText('Hidden')).toBeVisible();
      await assertE2eTenantInvariants(request, 'assembly completion ' + width);
      errors.assertClean({ allowHttpStatuses: [409] });
    });
  });
}
