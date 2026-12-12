import { expect, test, type Page } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

async function choose(page: Page, field: string, value: string) {
  const input = page.getByRole('dialog').getByRole('combobox', { name: field, exact: true });

  await input.fill(value);
  await page.getByRole('option').filter({ hasText: value }).click();
}

test('a BOM saves distinct component quantities and wastage and rejects the finished good as a component', async ({ page, request }, info) => {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const codes = ['KIT-', 'PLUG-', 'CABLE-'].map(prefix => prefix + suffix);

  await enableModulesForE2e(request);

  for (const code of codes) {
    const response = await request.post('/api/masters/products', {
      data: { code, name: code.split('-')[0] + ' part', salePriceMajor: '100', purchaseCostMajor: '20' },
    });

    expect(response.status(), await response.text()).toBe(201);
  }

  await page.goto('/inventory/manufacturing');
  await page.getByRole('button', { name: 'New Recipe' }).click();
  const dialog = page.getByRole('dialog');
  const save = dialog.getByRole('button', { name: 'Save BOM' });

  await dialog.getByLabel('BOM Code').fill('BOM-' + suffix);
  await dialog.getByLabel('Recipe Name').fill('Travel kit');
  await choose(page, 'Finished Good', 'KIT-' + suffix);
  await dialog.getByLabel('Output per batch').fill('3');
  await dialog.getByLabel('Expected output wastage (%)').fill('2.5');
  await choose(page, 'Component SKU 1', 'KIT-' + suffix);
  await expect(save).toBeDisabled();
  await expect(dialog.getByRole('alert')).toContainText('finished good');
  await choose(page, 'Component SKU 1', 'PLUG-' + suffix);
  await dialog.getByLabel('Qty / batch 1').fill('3');
  await dialog.getByRole('button', { name: 'Add component' }).click();
  await expect(save).toBeDisabled();
  await dialog.getByRole('button', { name: 'Add component' }).click();
  await choose(page, 'Component SKU 3', 'CABLE-' + suffix);
  await dialog.getByLabel('Qty / batch 3').fill('4.2501');
  await dialog.getByLabel('Wastage % 3').fill('1.25');
  await dialog.getByRole('button', { name: 'Remove component 2' }).click();
  await expect(dialog.getByLabel('Qty / batch 2')).toHaveValue('4.2501');
  await expect(save).toBeEnabled();
  await page.screenshot({ path: info.outputPath('bom-desktop.png'), animations: 'disabled' });
  const posted = page.waitForResponse(r => r.url().endsWith('/api/manufacturing/boms') && r.request().method() === 'POST');

  await dialog.getByLabel('Wastage % 2').press('Control+Enter');
  const response = await posted;

  expect(response.status(), await response.text()).toBe(201);
  await expect(dialog).toBeHidden();
  const overview = await (await request.get('/api/manufacturing/overview')).json() as {
    boms: Array<{ code: string; components: unknown[] }>;
  };

  expect(overview.boms.find(row => row.code === ('BOM-' + suffix).toUpperCase())).toMatchObject({
    componentCount: 2, expectedWastagePct: 2.5, yieldQtyBase: 3, components: [
      { productName: 'PLUG part', qtyPerBatch: 3, wastageBps: 0 },
      { productName: 'CABLE part', qtyPerBatch: 4.2501, wastageBps: 125 },
    ],
  });
  guard.assertClean();
});

test.describe('Budget lines on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, colorScheme: 'dark' });

  test('save an income and an expense target together without a duplicate account', async ({ page, request }, info) => {
    const guard = attachBrowserErrorGuards(page);
    const name = 'Workshop ' + crypto.randomUUID().slice(0, 8);
    const overview = '/api/projects-budgets/overview';

    await enableModulesForE2e(request);
    const initial = await (await request.get(overview)).json() as { pnlAccounts: Array<{ code: string; category: string }> };
    const income = initial.pnlAccounts.find(a => a.category === 'income')?.code ?? '';
    const expense = initial.pnlAccounts.find(a => a.category === 'expense')?.code ?? '';

    expect(income && expense).toBeTruthy();
    await page.goto('/accounts/projects');
    await page.getByRole('button', { name: 'New Budget' }).tap();
    const dialog = page.getByRole('dialog');
    const save = dialog.getByRole('button', { name: 'Save Budget' });

    await dialog.getByLabel('Budget Name').fill(name);
    await choose(page, 'Income or expense account 1', income);
    await dialog.getByLabel(/Annual target 1/).fill('2300.07');
    await dialog.getByRole('button', { name: 'Add budget line' }).tap();
    await expect(save).toBeDisabled();
    await dialog.getByRole('combobox', { name: 'Income or expense account 2' }).fill(income);
    await expect(page.getByRole('option').filter({ hasText: income })).toHaveCount(0);
    await choose(page, 'Income or expense account 2', expense);
    await dialog.getByLabel(/Annual target 2/).fill('900.03');
    await dialog.getByRole('button', { name: 'Add budget line' }).tap();
    await dialog.getByRole('button', { name: 'Remove budget line 3' }).tap();
    await expect(dialog.getByLabel(/Annual target 2/)).toHaveValue('900.03');
    await save.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('budget-phone.png'), animations: 'disabled' });
    const posted = page.waitForResponse(r => r.url().endsWith('/api/projects-budgets/budgets') && r.request().method() === 'POST');

    await save.tap();
    const response = await posted;

    expect(response.status(), await response.text()).toBe(201);
    expect(response.request().postDataJSON().lines).toEqual([
      { accountCode: income, annualBudgetMajor: '2300.07' },
      { accountCode: expense, annualBudgetMajor: '900.03' },
    ]);
    await expect(dialog).toBeHidden();
    const saved = await (await request.get(overview)).json() as { budgets: Array<{ name: string; rows: unknown[] }> };

    expect(saved.budgets.find(row => row.name === name)).toMatchObject({
      totalBudgetIncome: 2300.07, totalBudgetExpense: 900.03, rows: expect.arrayContaining([
        expect.objectContaining({ accountCode: income, budget: 2300.07 }),
        expect.objectContaining({ accountCode: expense, budget: 900.03 }),
      ]),
    });
    guard.assertClean();
  });
});
