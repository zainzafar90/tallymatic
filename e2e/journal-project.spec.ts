import { expect, test, type Locator } from '@playwright/test';
import { NOMINAL_CODES } from '../apps/api/src/modules/ledger/nominal-codes.js';
import { attachBrowserErrorGuards } from './e2e-helpers.js';

async function pick(input: Locator, code: string) {
  await input.fill(code);
  await input.page().getByRole('option', { name: new RegExp('^' + code + ' ·') }).click();
  await expect(input).toHaveValue(new RegExp('^' + code + ' ·'));
}

test('a saved manual Journal Entry retains Project tags through posting, P&L and cash flow', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const settings = '/api/settings/smart';
  const { modules } = await (await request.get(settings)).json();
  const setProjects = (projects: boolean) => request.put(settings, { data: { modules: { projects } } });
  const code = 'P-' + crypto.randomUUID().slice(0, 8).toUpperCase();
  const name = 'Maintenance ' + code;
  const created = await request.post('/api/projects-budgets/projects', { data: { code, name: 'Project P' } });

  expect(created.status()).toBe(201);
  const { project } = await created.json();
  const open = page.getByRole('button', { name: 'Manual Journal', exact: true });
  const drawer = page.getByRole('dialog', { name: /Post Manual Journal/ });
  const accounts = drawer.getByRole('combobox', { name: 'Account', exact: true });
  const projects = drawer.getByRole('combobox', { name: 'Project (optional)' });
  const drafts = page.getByRole('dialog', { name: 'Drafts & templates' });
  const saved = drafts.getByRole('listitem').filter({ hasText: name });
  const showDrafts = drawer.getByRole('button', { name: 'Drafts & templates' });
  const debit = drawer.getByLabel('Debit', { exact: true }).first();
  const credit = drawer.getByLabel('Credit', { exact: true }).last();

  try {
    expect((await setProjects(true)).ok()).toBe(true);
    await page.goto('/accounts/journals');
    await open.click();
    await drawer.locator('#jv-memo').fill(name);
    await pick(accounts.first(), NOMINAL_CODES.OFFICE_MAINTENANCE);
    await debit.fill('100');
    await debit.press('Enter');
    await expect(drawer.getByLabel('Credit', { exact: true }).first()).toBeFocused();
    await pick(accounts.last(), NOMINAL_CODES.CURRENT_BANK);
    await credit.fill('100');
    await pick(projects.first(), code);
    await expect(projects.last()).toHaveValue('');
    await pick(projects.last(), code);
    await showDrafts.click();
    await drafts.getByLabel('Name for saved work').fill(name);
    await drafts.getByRole('button', { name: 'Save draft' }).click();
    await expect(drafts).toBeHidden();
    await page.reload();
    await open.click();
    await expect(projects.first()).toHaveValue('');
    await showDrafts.click();
    await saved.getByRole('button', { name: 'Resume' }).click();
    await saved.getByRole('button', { name: 'Confirm' }).click();
    await expect(drafts).toBeHidden();
    await expect(projects.first()).toHaveValue(code + ' · Project P');
    await expect(projects.last()).toHaveValue(code + ' · Project P');

    const posting = page.waitForResponse(r => r.url().endsWith('/api/accounting/journals') && r.request().method() === 'POST');

    await credit.press('Control+Enter');
    const posted = await posting;

    expect(posted.status(), await posted.text()).toBe(201);
    await expect(drawer).toBeHidden();

    async function report(presetName: string) {
      const result = await request.post('/api/reports/run', {
        data: { engineId: 'projects_accounting', presetName, projectId: project.id },
      });

      expect(result.status(), await result.text()).toBe(200);

      return (await result.json()).report.rows;
    }

    expect(await report('project_pnl')).toMatchObject([{ code, expense: 100, netProfit: -100 }]);
    expect(await report('project_cash_summary')).toMatchObject([{ code, credit: 100, net: -100 }]);
    guard.assertClean();
  } finally {
    await setProjects(modules.projects);
  }
});

test('the journal drawer respects Project and manual journal permissions and supports empty directories', async ({ page }) => {
  const guard = attachBrowserErrorGuards(page);
  const open = page.getByRole('button', { name: 'Manual Journal', exact: true });
  const projects = page.getByRole('combobox', { name: 'Project (optional)' });
  let lookups = 0;
  let canCreate = true;
  let canView = true;

  await page.route('**/api/settings/smart', async route => {
    const settings = await (await route.fetch()).json();

    await route.fulfill({ json: { ...settings, modules: { ...settings.modules, projects: true } } });
  });
  await page.route('**/api/projects-budgets/overview', async route => {
    lookups += 1;
    await route.fulfill({ json: { projects: [] } });
  });
  await page.route('**/api/session', async route => {
    const session = await (await route.fetch()).json();
    const permissions = {
      manual_journals: canCreate ? ['view', 'add'] : ['view'],
      project_master: canView ? ['view'] : [],
      trial_balance: ['view'],
    };

    await route.fulfill({ json: { ...session, actorRole: 'clerk', isOrgAdmin: false, permissions } });
  });
  await page.goto('/accounts/journals');
  await open.click();
  await expect(page.getByText(/No active Projects/)).toBeVisible();
  await expect(projects).toHaveCount(0);
  await expect(page.getByRole('dialog').getByRole('combobox', { name: 'Account' })).toHaveCount(2);

  const baseline = lookups;

  canView = false;
  await page.reload();
  await open.click();
  await expect(page.locator('#jv-memo')).toBeVisible();
  await expect(projects).toHaveCount(0);
  await expect(page.getByText(/No active Projects/)).toHaveCount(0);
  expect(lookups).toBe(baseline);

  canCreate = false;
  await page.reload();
  await expect(page.getByText('Books Balanced', { exact: true }).first()).toBeVisible();
  await expect(open).toHaveCount(0);
  guard.assertClean();
});
