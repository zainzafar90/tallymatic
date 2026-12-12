import { expect, type Page } from '@playwright/test';

export async function purchaseDraft(page: Page, title: string, name: string, action: 'Save draft' | 'Save as template' | 'Use template' | 'Resume') {
  const panel = page.getByRole('dialog', { name: title, exact: true });

  await page.getByRole('button', { name: title, exact: true }).click();

  if (action === 'Resume' || action === 'Use template') {
    await panel.getByRole('listitem').filter({ hasText: name }).getByRole('button', { name: action, exact: true }).click();
    await panel.getByRole('button', { name: 'Confirm', exact: true }).click();
  } else {
    await panel.getByLabel('Name for saved work').fill(name);
    await panel.getByRole('button', { name: action, exact: true }).click();
  }

  await expect(panel).toHaveCount(0);
}
