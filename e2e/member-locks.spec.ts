import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { attachBrowserErrorGuards } from './e2e-helpers.js';

const path = '/api/governance/members/lock-dates';

async function createMember(request: APIRequestContext, name: string, email: string) {
  const overview = await (await request.get('/api/governance/overview')).json();
  const role: { id: string } = overview.roles.find((row: { name: string }) => /cashier/i.test(row.name)) ?? overview.roles[0];
  const response = await request.post('/api/governance/members', {
    data: { name, email, roleId: role.id },
  });

  expect(response.status()).toBe(201);

  return (await response.json()).member.userId as string;
}

async function rule(page: Page, name: string) {
  await page.getByLabel('Lock Rule', { exact: true }).click();
  await page.getByRole('option', { name }).click();
}

async function save(page: Page, name = 'Apply lock') {
  const dialog = page.getByRole('dialog');
  const result = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'PATCH');

  await dialog.getByRole('button', { name, exact: true }).click();
  expect((await result).status()).toBe(200);
  await expect(dialog).toHaveCount(0);
}

for (const width of [1440, 375]) {
  test('Lock Dates apply together, keep a zero-day window and unlock at ' + width, async ({ request, page }, info) => {
    const guard = attachBrowserErrorGuards(page);
    const names = width === 1440 ? ['Aisha Khan', 'Bilal Malik'] : ['Sana Ali', 'Omar Saeed'];

    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: width === 375 ? 'dark' : 'light' });

    for (const [i, name] of names.entries()) {
      await createMember(request, name, `team${width}-${i}@example.test`);
    }

    await page.goto('/settings');
    await page.getByRole('button', { name: 'Open Settings' }).click();
    await page.getByRole('menuitem', { name: 'Lock Dates', exact: true }).click();
    await expect(page).toHaveURL(/settingsTab=lock-dates/);

    const edit = page.getByRole('button', { name: 'Edit lock (2)' });
    const dialog = page.getByRole('dialog');
    const pick = async () => {
      for (const name of names) {
        await page.getByRole('checkbox', { name: new RegExp(name) }).check();
      }

      await edit.press('Enter');
    };

    await expect(page.getByRole('button', { name: 'Edit lock (0)' })).toBeDisabled();
    await pick();
    await expect(dialog.getByRole('button', { name: 'Apply lock' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await edit.click();
    await page.getByLabel('Lock Entries On or Before', { exact: true }).click();
    await page.getByRole('button', { name: /^Today \(/ }).click();
    await expect(dialog.getByText(/also blocks posting on today/)).toBeVisible();
    await save(page);
    await page.reload();
    await expect(page.getByText(/Locked up to/)).toHaveCount(2);
    await pick();
    await rule(page, 'Rolling Date Lock');

    const days = page.getByRole('spinbutton');

    await days.fill('0');
    expect(await days.evaluate(input => input.getBoundingClientRect().left >= 0 && input.getBoundingClientRect().right <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('locks-editor-' + width + '.png') });
    await days.fill('-1');
    await dialog.getByRole('button', { name: 'Apply lock' }).click();
    await expect(days).toHaveValue('-1');
    await days.fill('0');
    await save(page);
    await expect(page.getByText('No backdating')).toHaveCount(2);
    await page.getByRole('button', { name: 'Lock Date History' }).click();
    await page.reload();
    const records = page.getByRole('listitem').filter({ hasText: new RegExp(names.join('|')) });

    await expect(records.filter({ hasText: 'No backdating' })).toHaveCount(2);
    await page.getByRole('heading', { name: 'Lock Date History' }).scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('locks-history-' + width + '.png') });
    await page.getByLabel('Member', { exact: true }).click();
    await page.getByRole('option', { name: new RegExp(names[0]) }).click();
    await expect(page.getByText('No backdating')).toHaveCount(1);
    await page.goto('/settings?settingsTab=users-roles');
    await page.getByRole('row').filter({ hasText: names[0] }).getByRole('button', { name: 'Edit Access' }).click();
    await expect(page.getByRole('spinbutton')).toHaveValue('0');
    await page.keyboard.press('Escape');
    await page.goto('/settings?settingsTab=lock-dates');
    await pick();
    await rule(page, 'No Date Lock');
    await save(page, 'Unlock dates');
    await expect(page.getByText('No backdating')).toHaveCount(0);
    guard.assertClean();
  });
}

test('date lock conflict keeps the new policy and asks for a fresh selection', async ({ request, page }) => {
  const guard = attachBrowserErrorGuards(page);
  const userId = await createMember(request, 'Imran Raza', 'lock-race@example.test');

  await page.goto('/settings?settingsTab=lock-dates');
  await page.getByRole('checkbox', { name: /Imran Raza/ }).check();
  await page.getByRole('button', { name: 'Edit lock (1)' }).click();
  await rule(page, 'Rolling Date Lock');
  await page.getByRole('spinbutton').fill('2');

  const concurrent = await request.patch('/api/governance/members/' + userId + '/policy', {
    data: { lockMode: 'rolling_days', rollingUnlockDays: 13 },
  });

  expect(concurrent.status()).toBe(200);
  await page.getByRole('button', { name: 'Apply lock' }).click();
  await expect(page.getByRole('alert')).toContainText('A selected member changed');
  await expect(page.getByRole('button', { name: 'Apply lock' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Today and 13 prior days')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit lock (0)' })).toBeDisabled();
  guard.assertClean({ allowHttpStatuses: [409] });
});

test('slow Lock Date changes submit once and a failed history read can be retried', async ({ request, page }, info) => {
  const guard = attachBrowserErrorGuards(page);
  const gate = Promise.withResolvers<void>();
  let writes = 0;
  let reads = 0;

  await createMember(request, 'Nadia Farooq', 'lock-slow@example.test');
  await page.route(url => url.pathname === path, async route => {
    if (route.request().method() === 'PATCH') {
      writes++;
      await gate.promise;
    } else if (++reads === 1) {
      await route.fulfill({ status: 409, json: { message: 'Simulated read conflict' } });

      return;
    }

    await route.continue();
  });
  await page.goto('/settings?settingsTab=lock-dates');
  const search = page.getByRole('searchbox', { name: 'Search by name, email or role' });

  await search.fill('z'.repeat(305));
  await expect(page.getByText('No matching active members.')).toBeVisible();
  await search.fill('Nadia');
  await page.getByRole('checkbox', { name: /Nadia Farooq/ }).press('Space');
  await page.getByRole('button', { name: 'Edit lock (1)' }).click();
  await rule(page, 'Rolling Date Lock');
  await page.getByRole('spinbutton').fill('5');

  try {
    await page.getByRole('button', { name: 'Apply lock' }).dblclick();
    await expect(page.getByRole('button', { name: 'Saving...' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('spinbutton')).toBeDisabled();
  } finally {
    gate.resolve();
  }

  await expect(page.getByText('Today and 5 prior days')).toBeVisible();
  expect(writes).toBe(1);
  await page.getByRole('button', { name: 'Lock Date History' }).click();
  await expect(page.getByRole('alert')).toContainText('Could not load lock history');
  await page.screenshot({ path: info.outputPath('lock-history-retry.png') });
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Nadia Farooq' })).toHaveCount(1);
  expect(reads).toBe(2);
  guard.assertClean({ allowHttpStatuses: [409] });
});
