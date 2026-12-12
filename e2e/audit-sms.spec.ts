import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { auditLogs, orgMemberPolicies, outboundMessages, withTenantTx } from '../packages/db/src/index.js';
import { todayPktIsoDate } from '../apps/web/src/app/format-date.js';
import { attachBrowserErrorGuards, getActiveOrgId, getE2eAppDb } from './e2e-helpers.js';

const day = todayPktIsoDate();
const createdAt = new Date(day + 'T00:00:00+05:00');
const previous = new Date(createdAt.getTime() - 1);
const recipient = 'Synthetic 010';

test.beforeAll(async ({ request }) => {
  const organizationId = await getActiveOrgId(request);

  await withTenantTx(getE2eAppDb(), organizationId, async tx => {
    const [member] = await tx.select().from(orgMemberPolicies);
    const audit = { organizationId, eventType: 'print_requested', entityType: 'cheque', createdAt };
    const sms = { organizationId, channel: 'sms', recipient, createdAt, body: 'test body', status: 'failed' };

    expect(member).toBeDefined();
    await tx.insert(auditLogs).values([audit, { ...audit, actorId: member?.userId }, { ...audit, createdAt: previous }]);
    await tx.insert(outboundMessages).values([
      sms, { ...sms, createdAt: previous }, { ...sms, channel: 'email' }, { ...sms, recipient: 'Other recipient' },
      ...Array.from({ length: 27 }, () => ({ ...sms, status: 'queued' })),
    ]);
  });
});

async function today(page: Page) {
  await page.getByLabel('Date range', { exact: true }).click();
  await page.getByRole('option', { name: 'Today', exact: true }).click();
}

async function auditSelection(page: Page) {
  await today(page);

  for (const [name, value] of [['Action Type', 'Print Requested'], ['Record Type', 'Cheque'], ['User', 'System']] as const) {
    await page.getByRole('combobox', { name, exact: true }).fill(value);
    await page.getByRole('option', { name: value, exact: true }).click();
  }
}

for (const width of [1440, 375]) {
  test('Karachi audit and export at ' + width, async ({ page }, info) => {
    const guard = attachBrowserErrorGuards(page);

    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
    await page.goto('/settings?settingsTab=activity&apage=1');
    await auditSelection(page);
    await expect(page.locator('tbody tr')).toHaveCount(1);
    await expect(page.locator('tbody')).toContainText(day + ' 00:00:00');
    await expect(page.locator('tbody')).toContainText('System');
    expect(page.url()).not.toContain('apage=');
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'User', exact: true })).toHaveValue('System');
    await expect(page.locator('tbody')).toContainText('Print Requested');
    await page.getByRole('heading', { name: 'Activity History' }).evaluate(el => el.scrollIntoView());
    await page.screenshot({ path: info.outputPath('settings.png') });

    await page.goto('/reports?reportId=governance_audit');
    await auditSelection(page);

    const dialog = page.getByRole('dialog');
    const response = page.waitForResponse(r => r.url().endsWith('/api/reports/run'));

    await dialog.getByRole('button', { name: 'Run Report' }).click();
    const result = await response;

    expect(result.request().postDataJSON()).toMatchObject({
      auditType: 'print_requested', auditEntityType: 'cheque', auditUserId: 'system', fromDate: day, toDate: day,
    });
    expect((await result.json()).report.rows).toEqual([expect.objectContaining({ date: day, actor: 'system' })]);
    await expect(dialog.locator('tbody')).toContainText(day);
    await dialog.locator('tbody').scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('report.png') });

    const file = page.waitForEvent('download');

    await dialog.getByRole('button', { name: 'Export CSV' }).click();

    const csv = await readFile(await (await file).path(), 'utf8');

    expect(csv.trim().split('\r\n')).toHaveLength(2);
    expect(csv).toContain('print_requested');
    await dialog.getByRole('button', { name: 'User List', exact: true }).click();
    await expect(dialog.getByRole('combobox', { name: 'Action Type' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Log List Report', exact: true }).click();
    await expect(dialog.getByRole('combobox', { name: 'User', exact: true })).toHaveValue('All Users');
    guard.assertClean();
  });

  test('SMS stored outcomes at ' + width, async ({ page }, info) => {
    const guard = attachBrowserErrorGuards(page);

    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
    await page.goto('/settings?settingsTab=import-plan');
    await page.getByRole('button', { name: 'SMS Log' }).click();

    const dialog = page.getByRole('dialog', { name: 'SMS Log' });

    await today(page);
    await dialog.getByRole('button', { name: 'Next' }).click();
    await dialog.getByRole('button', { name: 'Stored status' }).click();
    await page.getByRole('option', { name: 'Failed', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('· 2');
    await dialog.getByRole('searchbox', { name: 'Recipient' }).fill('010');
    await expect(dialog.getByRole('status')).toContainText('· 1');
    await expect(dialog.getByRole('listitem')).toContainText(recipient);
    await expect(dialog.getByRole('listitem')).toContainText(day + ' 00:00:00');
    await expect(dialog).not.toContainText('test body');
    expect(page.url()).not.toContain('010');
    await page.screenshot({ path: info.outputPath('sms.png') });
    await dialog.getByRole('searchbox', { name: 'Recipient' }).fill('no matching recipient');
    await expect(dialog.getByRole('status')).toContainText('· 0');
    guard.assertClean();
  });
}
