import { expect, test } from '@playwright/test';
import { NOMINAL_CODES } from '../apps/api/src/modules/ledger/nominal-codes.js';
import type { BankingOverviewDto } from '../apps/web/src/features/banking/banking.types';
import { attachBrowserErrorGuards } from './e2e-helpers.js';

test('choose PDC settlement date, cancel or post once', async ({ page, request }, info) => {
  const guard = attachBrowserErrorGuards(page);
  const { suppliers, today } = await (await request.get('/api/banking/overview')).json() as BankingOverviewDto;
  const past = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  const number = 'Settle-' + Date.now();
  const create = await request.post('/api/banking/pdcs', {
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    data: {
      direction: 'PDCP', partyId: suppliers[0]?.id, bankAccountCode: NOMINAL_CODES.CURRENT_BANK, issuingBankName: 'Test Bank',
      chequeDate: past, depositDate: past, amountMinor: '1234', chequeNumber: number,
    },
  });

  expect(create.status(), await create.text()).toBe(201);
  const { pdc } = await create.json() as { pdc: { id: string } };
  const url = '/api/banking/pdcs/' + pdc.id + '/transition';
  const result = await request.post(url, { headers: { 'Idempotency-Key': crypto.randomUUID() }, data: { event: 'PRESENT' } });

  expect(result.status(), await result.text()).toBe(200);
  const posted: unknown[] = [];

  page.on('request', req => {
    if (req.url().endsWith(url)) {
      posted.push(req.postDataJSON());
    }
  });
  await page.setViewportSize({ width: 375, height: 850 });
  await page.goto('/accounts/cheques');
  await page.getByLabel('Cheque, bank or party').fill(number);

  const row = page.getByRole('row').filter({ hasText: number });
  const open = row.getByRole('button', { name: 'Clear & Post' });
  const dialog = page.getByRole('dialog');

  await open.click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(posted).toHaveLength(0);
  await open.click();
  await dialog.getByRole('button', { name: 'Clearing date' }).click();

  if (today.endsWith('-01')) {
    await page.getByRole('button', { name: /previous month/i }).click();
  }

  await page.locator('td[data-day="' + past + '"] button').click();
  await page.screenshot({ path: info.outputPath('admin-pdc-375.png'), animations: 'disabled' });
  await dialog.getByRole('button', { name: 'Clear & Post' }).dblclick();
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText(/cleared/i);
  expect(posted).toEqual([{ event: 'CLEAR', actionDate: past, allocationMode: 'pro_rata' }]);
  guard.assertClean();
});
