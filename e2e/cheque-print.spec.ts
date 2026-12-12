import { expect, test } from '@playwright/test';
import { NOMINAL_CODES } from '../apps/api/src/modules/ledger/nominal-codes.js';
import type { BankingOverviewDto } from '../apps/web/src/features/banking/banking.types';
import { attachBrowserErrorGuards } from './e2e-helpers.js';

test('saves cheque formats and rechecks a PKR Supplier cheque at print time', async ({ request, page }) => {
  const guard = attachBrowserErrorGuards(page);
  const overview = await request.get('/api/banking/overview');
  const { suppliers, today } = await overview.json() as BankingOverviewDto;
  const number = 'PR-' + Date.now();
  const create = await request.post('/api/banking/pdcs', {
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    data: {
      direction: 'PDCP', partyId: suppliers[0]?.id, bankAccountCode: NOMINAL_CODES.CURRENT_BANK, issuingBankName: 'Test Bank',
      chequeDate: today, depositDate: today, amountMinor: '1234567', chequeNumber: number,
    },
  });

  expect(create.status(), await create.text()).toBe(201);

  const { pdc } = await create.json() as { pdc: { id: string } };
  const row = page.getByRole('row').filter({ hasText: number });
  const open = row.getByRole('button', { name: 'Print cheque' });
  const dialog = page.getByRole('dialog');
  const print = dialog.getByRole('button', { name: 'Print cheque', exact: true });
  const reprint = dialog.getByRole('button', { name: 'Confirm reprint' });
  const reason = dialog.getByLabel('Reason for reprint');

  await page.goto('/accounts/cheques');
  const search = page.getByLabel('Cheque, bank or party');

  await search.fill('Unmatched-' + number);
  await expect(open).toHaveCount(0);
  await search.fill(number.toLowerCase());
  await expect(open).toBeVisible();
  await page.getByRole('button', { name: 'Cheque Formats' }).click();
  await expect(print).toHaveCount(0);
  await dialog.getByLabel('Format name').fill('Local bank');
  await dialog.getByLabel('Leaf width').fill('185');
  await dialog.getByRole('button', { name: 'Save format' }).click();
  await expect(dialog.getByRole('button', { name: 'Update format' })).toBeVisible();
  await page.reload();
  await expect(search).toHaveValue(number.toLowerCase());
  await open.click();
  await dialog.getByRole('button', { name: 'Open format' }).click();
  await page.getByRole('option', { name: /Local bank/ }).click();
  await expect(dialog.getByLabel('Leaf width')).toHaveValue('185');
  await expect(dialog.locator('svg[direction=ltr]')).toContainText('**12,345.67**');
  await dialog.getByLabel('Leaf width').fill('150');
  await expect(print).toBeDisabled();
  await dialog.getByLabel('Leaf width').fill('185');

  const frame = dialog.locator('iframe');
  const image = await dialog.locator('svg[direction=ltr]').screenshot();

  await dialog.locator('input[type=file]').setInputFiles({ name: 'scan.png', mimeType: 'image/png', buffer: image });
  await expect(dialog.locator('img')).toBeVisible();
  await expect(dialog.locator('fieldset')).toHaveJSProperty('disabled', false);
  expect(await dialog.locator('fieldset').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await test.info().attach('Cheque preview', { body: await page.screenshot(), contentType: 'image/png' });

  await frame.evaluate(element => {
    if (element instanceof HTMLIFrameElement && element.contentWindow) {
      element.contentWindow.print = () => {
        element.dataset.prints = String(Number(element.dataset.prints ?? 0) + 1);
      };
    }
  });

  await dialog.getByLabel('Start X').fill('8');
  await print.click();
  await expect(page.getByText(/Fields overlap/)).toBeVisible();
  await expect(frame).not.toHaveAttribute('data-prints', '1');
  await expect(dialog.getByText('Print requests · 0')).toBeVisible();
  await dialog.getByLabel('Start X').fill('130');
  await print.click();
  await expect(frame).toHaveAttribute('data-prints', '1');
  await expect(frame.contentFrame().locator('img')).toHaveCount(0);
  await expect(frame.contentFrame().locator('svg')).toHaveAttribute('width', '185mm');
  await expect(frame.contentFrame().locator('svg')).toContainText('Sixty Seven Paise Only');
  await expect(dialog.getByText('Print requests · 1')).toBeVisible();
  await expect(reprint).toBeDisabled();
  await reason.fill('   ');
  await expect(reprint).toBeDisabled();
  await reason.fill('Paper jam');
  await reprint.click();
  await expect(frame).toHaveAttribute('data-prints', '2');
  await expect(dialog.getByText('Print requests · 2')).toBeVisible();
  await expect(dialog.getByText(/Paper jam/)).toBeVisible();
  await expect(reason).toHaveValue('');
  await expect(reprint).toBeDisabled();

  const present = await request.post('/api/banking/pdcs/' + pdc.id + '/transition', {
    headers: { 'Idempotency-Key': crypto.randomUUID() }, data: { event: 'PRESENT', actionDate: today },
  });

  expect(present.ok()).toBe(true);

  const response = page.waitForResponse(r => r.url().endsWith('/' + pdc.id + '/print') && r.request().method() === 'POST');

  await reason.fill('Print cancelled');
  await reprint.click();
  expect((await response).status()).toBe(409);
  await expect(reprint).toBeDisabled();
  await expect(frame).toHaveAttribute('data-prints', '2');
  await page.reload();
  await expect(row).toBeVisible();
  await expect(open).toHaveCount(0);
  guard.assertClean({ allowHttpStatuses: [409] });
});
