import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('tax reports send the chosen Branch and clear it for all Branches', async ({ request, page }, info) => {
  const guard = attachBrowserErrorGuards(page);

  await enableModulesForE2e(request);

  const name = 'East branch';
  const result = await request.post('/api/organization/branches', { data: { code: 'TAXEAST', name } });

  expect(result.status(), await result.text()).toBe(201);

  const { branch } = await result.json() as { branch: { id: string } };

  try {
    await page.goto('/reports');
    await page.getByPlaceholder(/Search/i).fill('GST Return Summary');
    await page.getByRole('button', { name: 'GST Return Summary', exact: true }).click();

    const dialog = page.getByRole('dialog');
    const select = dialog.getByLabel('Branch', { exact: true });

    for (const [label, id] of [[name, branch.id], ['All branches', undefined]] as const) {
      await select.click();
      await page.getByRole('option', { name: label, exact: true }).click();
      await expect(select).toContainText(label);

      const completed = page.waitForResponse(res => res.url().endsWith('/api/reports/run'));

      await dialog.getByRole('button', { name: /Run Report/i }).click();

      const response = await completed;

      expect(response.status(), await response.text()).toBe(200);
      expect(response.request().postDataJSON().branchId).toBe(id);

      if (id) {
        await expect(page).toHaveURL(new RegExp('branch=' + id));
        await page.screenshot({ path: info.outputPath('tax-branch.png') });
      }
    }

    guard.assertClean();
  } finally {
    const retired = await request.patch('/api/organization/branches/' + branch.id, { data: { status: 'inactive' } });

    expect(retired.status()).toBe(200);
  }
});
