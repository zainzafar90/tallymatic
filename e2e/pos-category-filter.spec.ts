import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

const glassPrefix = 'Glass Protector ' + crypto.randomUUID().slice(0, 8);
const CATEGORY_NAMES = [
  'Airbuds',
  'Battery',
  'Battery - NOG',
  glassPrefix + ' : 11 Pro OG Glass',
  glassPrefix + ' : MEGO OG Glass',
  glassPrefix + ' : Ortho OG Glass',
];

test.describe('POS category filter search', () => {
  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);

    for (const name of CATEGORY_NAMES) {
      const res = await request.post('/api/masters/categories', { data: { name } });

      expect([201, 409]).toContain(res.status());
    }
  });

  test('filters as you type, toggles with keyboard, shows empty state, closes on Escape', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.setViewportSize({ width: 1024, height: 600 });
    await page.goto('/pos');

    const trigger = page.getByRole('button', { name: /Filter by product category/i });

    await trigger.click();
    const search = page.getByPlaceholder('Search categories...');
    const options = page.getByRole('option');

    await expect(search).toBeFocused();
    await search.fill(glassPrefix.toLowerCase());
    await expect(options).toHaveCount(3);

    for (const text of await options.allInnerTexts()) {
      expect(text).toContain(glassPrefix);
    }

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(trigger).toHaveText(/Glass Protector/);

    await page.keyboard.press('Enter');
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'false');

    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Show all categories' }).click();
    await expect(search).toBeFocused();
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'false');

    await search.fill('zzzz');
    await expect(options).toHaveCount(0);
    await expect(page.getByText(/No matches for/)).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(search).toBeHidden();
    await expect(trigger).toHaveText('All Categories');
    guard.assertClean();
  });
});
