import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

for (const spec of [
  { path: '/accounts/cash-bank/transfers', button: 'New Transfer', input: '#bank-amt', value: '152.56', template: true },
  { path: '/accounts/journals', button: 'Manual Journal', input: '#jv-memo', value: 'Freight accrual', template: false },
]) {
  test(spec.button + ' restores unposted work from a new page', async ({ page, request }) => {
    const guard = attachBrowserErrorGuards(page);
    const name = spec.button + ' ' + crypto.randomUUID().slice(0, 6);
    const title = 'Drafts & templates';
    const drafts = page.getByRole('dialog', { name: title, exact: true });
    const item = drafts.getByRole('listitem').filter({ hasText: name });

    await enableModulesForE2e(request);
    await page.goto(spec.path);
    await page.getByRole('button', { name: spec.button, exact: true }).click();
    await page.locator(spec.input).fill(spec.value);
    await page.getByRole('button', { name: title }).click();
    await drafts.getByLabel('Name for saved work').fill(name);
    await drafts.getByRole('button', { name: spec.template ? 'Save as template' : 'Save draft' }).click();
    await expect(drafts.getByLabel('Name for saved work')).toBeHidden();
    await page.reload();
    await page.getByRole('button', { name: spec.button, exact: true }).click();
    await expect(page.locator(spec.input)).toHaveValue('');
    await page.getByRole('button', { name: title }).click();
    await item.getByRole('button', { name: spec.template ? 'Use template' : 'Resume' }).click();
    await item.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.locator(spec.input)).toHaveValue(spec.value);
    guard.assertClean();
  });
}
