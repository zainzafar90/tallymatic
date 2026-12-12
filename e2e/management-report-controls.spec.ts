import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

for (const width of [375, 1440]) {
  test('dated financial statements, import dimensions and user policy filters at ' + width, async ({ page, request }, info) => {
    const guard = attachBrowserErrorGuards(page);
    const dialog = page.getByRole('dialog');
    const capture = async (name: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ animations: 'disabled', path: info.outputPath(name + '-' + width + '.png') });
    };
    const run = async () => {
      const done = page.waitForResponse(res => res.url().endsWith('/api/reports/run'));

      await dialog.getByRole('button', { name: 'Run Report' }).click();
      const result = await done;

      expect(result.status(), await result.text()).toBe(200);

      return result.request().postDataJSON();
    };

    await enableModulesForE2e(request);
    const vendor = await request.post('/api/masters/suppliers', {
      data: { businessName: 'Seaport ' + crypto.randomUUID().slice(0, 8), customFields: ['Karachi', '', '', ''] },
    });

    expect(vendor.status()).toBe(201);
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(theme => localStorage.setItem('tezaccount-theme', theme), width === 375 ? 'dark' : 'light');
    await page.goto('/reports?reportId=financial_statements');
    await dialog.getByLabel('Date range', { exact: true }).click();
    await page.getByRole('option', { name: 'Today', exact: true }).click();
    const current = await run();

    expect(current.fromDate).toEqual(current.toDate);
    await expect(dialog.getByRole('columnheader', { name: 'Opening Balance' })).toBeVisible();
    await capture('balances');
    await page.goto('/reports?reportId=landed_cost_lc');
    await expect(dialog.getByRole('button', { name: 'Suppliers', exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Nominal', exact: true })).toBeVisible();
    await dialog.getByText('Report fields', { exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Field 1', exact: true })).toBeVisible();
    await capture('landed');
    await page.goto('/reports?reportId=governance_audit');
    await dialog.getByRole('button', { name: 'User List', exact: true }).click();
    const input = dialog.getByLabel('Name', { exact: true });

    await input.fill('Z'.repeat(320));
    await expect(input).toHaveValue('Z'.repeat(180));
    await dialog.getByLabel('Fixed Sale Price', { exact: true }).click();
    await page.getByRole('option', { name: 'Editable', exact: true }).click();
    expect(await run()).toMatchObject({ memberName: 'Z'.repeat(180), salePriceMode: 'editable' });
    await expect(dialog.locator('tbody')).toHaveCount(0);
    await input.clear();
    expect(await run()).not.toHaveProperty('memberName');
    await capture('member-list');
    await page.goto('/reports?reportId=order_pipeline');
    const selectPreset = async (name: string) => {
      await dialog.getByRole('combobox', { name: 'Report', exact: true }).fill(name);
      await page.getByRole('option', { name, exact: true }).click();
    };
    const number = dialog.getByLabel('Document From', { exact: true });

    await selectPreset('Sale Quotations By Date');
    await number.fill('SQ-0058');
    await selectPreset('Sale Quotations Detail By Date');
    await expect(number).toHaveValue('SQ-0058');
    await selectPreset('Sale Orders By Date');
    await expect(number).toHaveValue('');
    guard.assertClean();
  });
}
