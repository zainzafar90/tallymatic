import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards } from './e2e-helpers.js';

test.describe('Better Auth sign-up, organization onboarding, and sign-in', () => {
  test('signs up a real user, onboards a new organization in browser, rejects bad password, and signs back in', async ({ browser }) => {
    const suffix = `${Date.now()}`;
    const email = `e2e-auth-${suffix}@tezaccount.test`;
    const password = `StrongPass!${suffix}`;
    const orgName = `E2E Auth Shop ${suffix.slice(-5)}`;
    const context = await browser.newContext();
    const page = await context.newPage();
    const guard = attachBrowserErrorGuards(page);

    try {
      const signUpRes = await context.request.post('/api/auth/sign-up/email', {
        data: { name: 'E2E Owner', email, password },
      });

      expect(signUpRes.ok(), await signUpRes.text()).toBe(true);

      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Create Your Business' })).toBeVisible();
      await expect(page.getByText(email)).toBeVisible();

      await page.locator('#org-name').fill(orgName);
      await page.getByLabel('What kind of shop is it?').click();
      await page.getByRole('option', { name: 'Retail shop with counter' }).click();
      await page.getByRole('button', { name: 'Launch Workspace' }).click();

      await expect(page.getByText(orgName).first()).toBeVisible({ timeout: 15_000 });

      const sessionRes = await context.request.get('/api/session');

      expect(sessionRes.ok()).toBe(true);
      const sessionBody = (await sessionRes.json()) as {
        authenticated: boolean;
        devMode: boolean;
        organization?: { name: string };
      };

      expect(sessionBody.authenticated).toBe(true);
      expect(sessionBody.devMode).toBe(false);
      expect(sessionBody.organization?.name).toBe(orgName);

      const signOutPromise = page.waitForResponse((res) => res.url().includes('/api/auth/sign-out') && res.ok());

      await page.getByRole('button', { name: 'Sign out' }).click();
      await signOutPromise;

      const badSignIn = await context.request.post('/api/auth/sign-in/email', {
        headers: { Origin: 'http://127.0.0.1:4011' },
        data: { email, password: 'WrongPassword123!' },
      });

      expect(badSignIn.status()).toBe(401);

      const goodSignIn = await context.request.post('/api/auth/sign-in/email', {
        headers: { Origin: 'http://127.0.0.1:4011' },
        data: { email, password },
      });

      expect(goodSignIn.ok()).toBe(true);

      await page.reload();
      await expect(page.getByText(orgName).first()).toBeVisible({ timeout: 15_000 });
      guard.assertClean({ allowHttpStatuses: [401] });
    } finally {
      await context.close();
    }
  });
});
