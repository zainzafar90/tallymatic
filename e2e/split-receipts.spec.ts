import { expect, test } from '@playwright/test';
import { assertE2eTenantInvariants, attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';
import { acceptedWorkflowEvents } from './workflow-events.js';

test('Cash invoice receives two payments and preserves row notes through the Credit toggle', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const events = acceptedWorkflowEvents(page);

  await enableModulesForE2e(request);
  await page.goto('/sales/invoices/new');
  await page.getByLabel(/^Customer$/).first().click();
  await page.getByRole('option', { name: /Bismillah|Bilal|Khan|Mobile|Tech|Traders/i }).first().click();
  await page.getByRole('radio', { name: 'Cash', exact: true }).click();
  await page.getByLabel(/^Product/).first().click();
  await page.getByRole('option').first().click();
  await expect(page.getByLabel(/^Reference/)).toHaveCount(0);
  await page.getByLabel('Amount Received Now').fill('0.25');

  const add = page.getByRole('button', { name: 'Add another receipt' });
  const first = page.getByRole('group', { name: 'Receipt 1' });
  const second = page.getByRole('group', { name: 'Receipt 2' });

  await add.click();
  await second.getByRole('button', { name: 'Remove receipt' }).click();
  await expect(page.getByLabel('Amount Received Now')).toHaveValue('0.25');
  await add.click();
  await first.getByLabel('Notes').fill('Counter');
  await second.getByLabel('Mode').click();
  await page.getByRole('option', { name: /Bank Transfer/ }).click();
  await second.getByLabel('Deposit Account').click();
  await page.getByRole('option').first().click();
  await second.getByLabel('Amount Received Now').fill('0.75');
  await second.getByLabel('Notes').fill('IBFT');
  await page.getByRole('radio', { name: 'Credit', exact: true }).click();
  await expect(second).toBeHidden();
  await page.getByRole('radio', { name: 'Cash', exact: true }).click();
  await expect(second.getByLabel('Notes')).toHaveValue('IBFT');

  const posted = page.waitForResponse(res => res.url().endsWith('/api/sales/invoices') && res.request().method() === 'POST');

  await page.getByRole('button', { name: /Post Invoice|Save & Post/i }).first().click();
  const response = await posted;

  expect(response.status()).toBe(201);
  expect(response.request().postDataJSON()).toMatchObject({
    inlineReceipts: [
      { amountMajor: '0.25', paymentMode: 'cash', notes: 'Counter' },
      { amountMajor: '0.75', paymentMode: 'bank_transfer', notes: 'IBFT' },
    ],
  });
  await expect(page.getByText(/SI-/).first()).toBeVisible();
  await expect.poll(() => events).toEqual(expect.arrayContaining([
    { workflow: 'sales_invoice', layout: 'desktop', outcome: 'started' },
    { workflow: 'sales_invoice', layout: 'desktop', outcome: 'success', durationMs: expect.any(Number) },
  ]));
  guard.assertClean();
  await assertE2eTenantInvariants(request, 'invoice-split-receipts');
});
