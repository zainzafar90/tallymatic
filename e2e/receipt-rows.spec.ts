import { expect, test } from '@playwright/test';
import { assertE2eTenantInvariants, attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('Receipt by Rows checks exact amounts and safely retries a lost acknowledgement', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const names = ['Red ', 'Blue '].map(color => color + crypto.randomUUID().slice(0, 8));
  const keys: string[] = [];
  const vouchers: string[][] = [];

  await enableModulesForE2e(request);

  for (const businessName of names) {
    const saved = await request.post('/api/masters/customers', { data: { businessName, termDays: 10 } });

    expect(saved.status(), await saved.text()).toBe(201);
  }

  await page.route('**/api/sales/tranches/batch', async route => {
    keys.push(route.request().headers()['idempotency-key'] ?? '');

    const response = await route.fetch();
    const { receipts } = await response.json() as { receipts: { voucherNo: string }[] };

    vouchers.push(receipts.map(row => row.voucherNo));

    if (keys.length === 1) {
      await route.fulfill({ response, body: '{' });

      return;
    }

    await route.fulfill({ response });
  });
  await page.goto('/sales/receipts');
  await page.getByRole('button', { name: 'Receipt by Rows' }).click();

  const dialog = page.getByRole('dialog', { name: 'Receipt by Rows' });

  await expect(dialog.getByRole('button', { name: 'Post 1 receipt' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Add row' }).click();

  for (const [index, name] of names.entries()) {
    await dialog.getByLabel('Customer', { exact: true }).nth(index).fill(name);
    await page.getByRole('option', { name: new RegExp(name) }).click();
    await dialog.getByLabel('Amount', { exact: true }).nth(index).fill('10.01');
  }

  const post = dialog.getByRole('button', { name: 'Post 2 receipts' });

  await dialog.getByLabel('Amount', { exact: true }).last().fill('1.001');
  await expect(post).toBeDisabled();
  await dialog.getByLabel('Amount', { exact: true }).last().fill('0.02');
  await dialog.getByRole('checkbox').check();
  await expect(dialog.getByText(/Total .*10.03/)).toBeVisible();
  await post.dblclick();
  await expect(dialog.getByRole('alert')).toContainText('Posting could not be confirmed');
  await expect(dialog.getByLabel('Amount', { exact: true }).first()).toBeDisabled();
  expect(keys).toHaveLength(1);
  await dialog.getByRole('button', { name: 'Retry' }).press('Enter');

  const posted = page.getByRole('dialog', { name: 'Receipts posted' });

  await expect(posted.getByRole('listitem')).toHaveCount(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toEqual(keys[0]);
  expect(vouchers[1]).toEqual(vouchers[0]);

  for (const name of names) {
    await expect(posted).toContainText(name);
  }

  await page.keyboard.press('Escape');
  await expect(posted).toHaveCount(0);
  await assertE2eTenantInvariants(request, 'batch-receipts');
  guard.assertClean();
});
