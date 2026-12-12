import { expect, test, type APIRequestContext } from '@playwright/test';
import { attachBrowserErrorGuards, getActiveOrgId } from './e2e-helpers.js';

async function seedSchedule(request: APIRequestContext, name: string) {
  const settings = await request.get('/api/settings/smart');
  const { preset, modules, preferences } = await settings.json();

  expect((await request.put('/api/settings/smart', { data: { preset, modules: { ...modules, workforce: true }, preferences } })).ok()).toBe(true);

  const overview = await request.get('/api/recurring/overview');
  const { today } = await overview.json();
  const date = new Date(today + 'T00:00:00Z');

  date.setUTCDate(date.getUTCDate() - 14);

  const start = date.toISOString().slice(0, 10);
  const response = await request.post('/api/recurring/templates', {
    data: {
      templateType: 'EP', name, nextRunDate: start, processAsDraft: true, pattern: 'daily',
      payload: { amountMajor: '54.75' },
    },
  });

  expect(response.status(), await response.text()).toBe(201);

  return { id: (await response.json()).template.id as string, start };
}

for (const width of [1440, 375]) {
  const theme = width === 375 ? 'dark' : 'light';

  test.describe('Missed Recurrence at ' + width, () => {
    test.use({ viewport: { width, height: 860 }, colorScheme: theme });

    test('reviews one pending occurrence, creates a single draft and restores filtered history', async ({ page, request }, info) => {
      const guard = attachBrowserErrorGuards(page);
      const name = width === 375 ? 'Delivery allowance' : 'Shop maintenance';
      const { id, start } = await seedSchedule(request, name);
      const organization = await getActiveOrgId(request);
      const file = (label: string) => info.outputPath('recurrence-' + label + '-' + width + '.png');
      let executed = 0;

      page.on('request', req => {
        if (req.url().includes('/api/recurring/templates/' + id + '/execute')) {
          executed++;
        }
      });
      await page.addInitScript(value => localStorage.setItem('tezaccount-theme', value), theme);
      await page.goto('/sales/invoices');
      await page.getByRole('button', { name: 'Open Settings' }).click();
      await page.getByRole('menuitem', { name: 'Missed Recurrence', exact: true }).click();
      await expect(page).toHaveURL(/accounts\/staff\/recurring/);
      await expect(page.getByRole('button', { name: 'Missed Recurrence' })).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByText(/first 12 dates/)).toBeVisible();

      const search = page.getByRole('searchbox', { name: 'Search schedule or date' });
      const rows = page.getByRole('listitem').filter({ hasText: name });
      const review = page.getByRole('button', { name: 'Review', exact: true });
      const dialog = page.getByRole('dialog');

      await search.fill('a'.repeat(320));
      await expect(page.getByText('No matching occurrences')).toBeVisible();
      await search.fill(name);
      await expect(rows).toHaveCount(12);
      await expect(rows.first()).toContainText(start);
      await expect(review).toHaveCount(1);
      await expect(review).toBeVisible();
      await page.getByRole('button', { name: 'Status', exact: true }).click();
      await page.getByRole('option', { name: 'Overdue' }).click();
      await expect(page.locator('[role="listbox"]')).toHaveCount(0);
      await expect(rows).toHaveCount(12);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: file('queue') });
      await review.press('Enter');
      await expect(dialog).toContainText(start);
      await expect(dialog).toContainText('Create a draft');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await page.getByRole('button', { name: 'Run Due Schedules Now' }).click();
      await expect(dialog).toContainText('including those hidden by filters');
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toBeHidden();
      expect(executed).toBe(0);
      await review.click();
      await dialog.getByRole('button', { name: 'Confirm run' }).dblclick();
      await expect(dialog).toBeHidden();
      await expect(rows.first()).not.toContainText(start);
      expect(executed).toBe(1);
      await page.getByRole('button', { name: 'History', exact: true }).click();

      const history = page.getByRole('searchbox', { name: 'Search schedule, date or voucher' });

      await history.fill(name);
      await expect(page).toHaveURL(/historyq=/);
      await page.reload();
      await expect(history).toHaveValue(name);
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText('Draft created');
      await expect(rows.first()).toContainText(start);
      await expect(rows.first()).toContainText('PKT');
      await rows.first().getByText('Record IDs').click();
      await expect(rows.first()).toContainText(organization);
      await expect(rows.first()).toContainText(id);
      await expect(rows.first()).toContainText('Execution ID');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: file('history') });
      await page.getByRole('button', { name: 'Schedules', exact: true }).click();
      await expect(page.getByRole('row').filter({ hasText: name })).toContainText('Pause');
      expect((await request.patch('/api/recurring/templates/' + id + '/status', { data: { status: 'paused' } })).status()).toBe(200);
      guard.assertClean();
    });
  });
}

test('failed history read can be retried without duplicate posting', async ({ page }, info) => {
  const guard = attachBrowserErrorGuards(page);
  const gate = Promise.withResolvers<void>();
  let requests = 0;

  await page.route('**/api/recurring/history?*', async route => {
    requests++;

    if (requests === 1) {
      await gate.promise;
      await route.fulfill({ status: 409, json: { message: 'Simulated read conflict' } });

      return;
    }

    await route.continue();
  });
  await page.goto('/accounts/staff/recurring?recurrence=history');
  await expect(page.getByText('Loading execution history…')).toBeVisible();
  gate.resolve();
  await expect(page.getByRole('alert')).toContainText('Could not load execution history');
  await page.screenshot({ path: info.outputPath('recurrence-retry.png') });
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('searchbox')).toBeVisible();
  await expect(page.getByText('Loading execution history…')).toHaveCount(0);
  expect(requests).toBe(2);
  guard.assertClean({ allowHttpStatuses: [409] });
});
