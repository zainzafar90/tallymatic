import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

for (const width of [375, 1440]) {
  test('compare explicit Project Budgets, clear them on changing reports at ' + width, async ({ page, request }, info) => {
    const guard = attachBrowserErrorGuards(page);
    const suffix = crypto.randomUUID().slice(0, 6);
    const post = async (path: string, body: object) => {
      const response = await request.post('/api/' + path, { data: body, headers: { 'Idempotency-Key': crypto.randomUUID() } });

      expect(response.ok(), await response.text()).toBe(true);

      return response;
    };

    await enableModulesForE2e(request);
    await post('platform/plan', { planCode: 'executive', billingCycle: 'monthly' });
    const overview = await request.get('/api/projects-budgets/overview');
    const { today, pnlAccounts } = await overview.json() as { today: string; pnlAccounts: { category: string; code: string }[] };
    const accountCode = pnlAccounts.find(a => a.category === 'income')?.code;
    const targets = ['Showroom', 'Workshop'];

    for (const name of targets) {
      const res = await post('projects-budgets/projects', { code: name[0] + suffix, name: name + ' ' + suffix });
      const { project } = await res.json() as { project: { id: string } };

      await post('projects-budgets/budgets', {
        name: name + ' plan ' + suffix, projectId: project.id, fiscalYear: 'Test', startDate: today, endDate: today,
        lines: [{ accountCode, annualBudgetMajor: name === 'Showroom' ? '2450.11' : '1025.01' }],
      });
    }

    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(theme => localStorage.setItem('tezaccount-theme', theme), width === 375 ? 'dark' : 'light');
    await page.goto('/reports?reportId=budget_variance');
    const dialog = page.getByRole('dialog');

    await dialog.getByRole('button', { name: /Project Profit/ }).click();
    await dialog.getByRole('button', { name: 'Budget Name', exact: true }).press('Enter');

    for (const name of targets) {
      await page.getByRole('option', { name: new RegExp(name + ' plan ' + suffix) }).click();
    }

    await page.keyboard.press('Escape');
    const run = async () => {
      const done = page.waitForResponse(r => r.url().endsWith('/api/reports/run'));

      await dialog.getByRole('button', { name: 'Run Report' }).click();
      const res = await done;

      expect(res.status(), await res.text()).toBe(200);

      return res.request().postDataJSON();
    };

    expect((await run()).budgetIds).toHaveLength(2);

    for (const name of targets) {
      await expect(dialog.getByRole('cell', { name: name + ' plan ' + suffix, exact: true })).toBeVisible();
    }

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('project-budgets-' + width + '.png'), animations: 'disabled' });
    await dialog.getByRole('button', { name: 'Budget Income Statement', exact: true }).click();
    expect(await run()).not.toHaveProperty('budgetIds');
    guard.assertClean();
  });
}
