import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { NOMINAL_CODES } from '../apps/api/src/modules/ledger/nominal-codes.js';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

for (const width of [375, 1440]) {
  test('pending cheques and combined account options at ' + width, async ({ page, request }, info) => {
    const guard = attachBrowserErrorGuards(page);
    const name = 'Orchard ' + crypto.randomUUID().slice(0, 6);
    const today = new Date().toISOString().slice(0, 10);
    const submit = (path: string, data: object) => request.post('/api/' + path, {
      data, headers: { 'Idempotency-Key': crypto.randomUUID() },
    });

    await enableModulesForE2e(request);

    const party = await submit('masters/customers', { businessName: name, termDays: 30 });
    const { customer } = await party.json() as { customer: { id: string } };
    const cheque = await submit('banking/pdcs', {
      partyId: customer.id, direction: 'PDCR', issuingBankName: 'Demo Bank', chequeNumber: name,
      chequeDate: today, depositDate: today, amountMajor: '145.67', bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
    });

    expect(cheque.status(), await cheque.text()).toBe(201);
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(theme => localStorage.setItem('tezaccount-theme', theme), width === 375 ? 'dark' : 'light');
    await page.goto('/reports?reportId=party_statements');

    const dialog = page.getByRole('dialog');
    const choose = async (label: string) => {
      await dialog.getByRole('combobox', { name: 'Report', exact: true }).fill(label);
      await page.getByRole('option', { name: label, exact: true }).click();
    };
    const button = (label: string) => dialog.getByRole('button', { name: label, exact: true });
    const show = dialog.getByRole('checkbox', { name: 'Include pending PDCs' });

    await choose('Combined Account Balances Summary');
    await button('Customers').press('Enter');
    await page.getByRole('option', { name: new RegExp(name) }).click();
    await page.keyboard.press('Escape');
    await show.press('Space');
    const requests: string[] = [];

    await page.route('**/api/reports/run', async route => {
      requests.push(route.request().postData() ?? '');
      const response = await route.fetch();

      await route.fulfill({ response });
    });
    await button('Run Report').dblclick();
    await expect(dialog.locator('tbody')).toContainText('145.67');
    expect(requests).toHaveLength(1);
    const download = page.waitForEvent('download');

    await button('Export CSV').click();
    const csv = await readFile(await (await download).path(), 'utf8');

    expect(csv).toContain('Pending PDCs In');
    expect(csv).toContain(name);
    expect(csv).toContain('145.67');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ animations: 'disabled', path: info.outputPath('statements-' + width + '.png') });
    await dialog.getByLabel('Account type', { exact: true }).click();
    await page.getByRole('option', { name: 'Customer', exact: true }).click();
    await expect(button('Suppliers')).toHaveCount(0);
    await expect(show).not.toBeChecked();
    await choose('Customers Activity Summary');
    await dialog.getByLabel('Accounts to show', { exact: true }).click();
    await page.getByRole('option', { name: 'With activity in period' }).click();
    await button('Run Report').click();
    await expect(dialog.locator('tbody')).toHaveCount(0);
    await expect.poll(() => requests.length).toBe(2);
    expect(JSON.parse(requests[1] ?? '{}')).toMatchObject({ activityRows: 'moving' });
    await choose('Customer List');
    await expect(show).toHaveCount(0);
    await expect(dialog.getByLabel('Accounts to show')).toHaveCount(0);
    guard.assertClean();
  });
}
