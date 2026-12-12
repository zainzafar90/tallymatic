import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

for (const width of [320, 390]) {
  const theme = width === 320 ? 'light' : 'dark';

  test.describe('Inspect report rows at ' + width, () => {
    test.use({ viewport: { width, height: 780 }, hasTouch: true, colorScheme: theme });

    test('opens long cells, navigates once per action and does not refetch the table', async ({ page, request }, info) => {
      const guard = attachBrowserErrorGuards(page);
      const description = 'SAMPLE'.repeat(55);
      let runs = 0;

      await enableModulesForE2e(request);
      await page.addInitScript(value => localStorage.setItem('tezaccount-theme', value), theme);
      await page.route('**/api/reports/run', async route => {
        runs += 1;
        const response = await route.fetch();
        const data = await response.json();

        expect(response.ok()).toBe(true);
        data.report.columns = [{ key: 'description', label: 'Description' }, { key: 'amount', label: 'Amount', type: 'number' }];
        data.report.rows = runs === 1 ? [{ description, amount: 12.03 }, { description: 'Second', amount: 0 }] : [];
        data.report.totals = { count: data.report.rows.length };
        await route.fulfill({ response, json: data });
      });
      await page.goto('/reports?reportId=ledger_activity');

      const run = page.getByRole('button', { name: 'Run Report' });

      await run.tap();
      const first = page.getByRole('button', { name: 'View row 1', exact: true });

      await expect(first).toBeVisible();
      await first.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('compact-' + width + '.png') });
      await first.focus();
      await page.keyboard.press('Enter');

      const detail = page.getByRole('dialog').filter({ has: page.locator('dl') });
      const next = detail.getByRole('button', { name: 'Next', exact: true });
      const previous = detail.getByRole('button', { name: 'Prev', exact: true });

      await expect(detail).toContainText(description);
      await expect(detail.locator('dd').last()).toHaveText('12.03');
      await expect(previous).toBeDisabled();
      expect(await detail.locator('dl').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath('long-' + width + '.png') });
      await next.tap();
      await expect(detail).toContainText('Second');
      await expect(detail.locator('dd').last()).toHaveText('0');
      await expect(next).toBeDisabled();
      await previous.tap();
      await expect(detail).toContainText('Row 1 of 2');
      await page.keyboard.press('Escape');
      await expect(detail).toHaveCount(0);
      await first.dblclick();
      await expect(detail).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(detail).toHaveCount(0);
      expect(runs).toBe(1);
      await run.tap();
      await expect(page.getByText('No Records in Selected Period')).toBeVisible();
      await expect(first).toHaveCount(0);
      expect(runs).toBe(2);
      guard.assertClean();
    });
  });
}
