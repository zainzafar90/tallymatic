import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards } from './e2e-helpers.js';

test('Products List uses the saved paper and allows a temporary PDF override', async ({ page, request }) => {
  const guard = attachBrowserErrorGuards(page);
  const { preferences } = await (await request.get('/api/settings/smart')).json();
  const original = preferences.productsListPaper ?? 'auto';
  const savePortrait = original === 'a3Landscape';
  const savedLabel = savePortrait ? 'A4 portrait' : 'A3 landscape';
  const exportPdf = async (dimensions: string) => {
    const file = page.waitForEvent('download');

    await page.getByRole('dialog').getByRole('button', { name: 'Export PDF' }).click();
    const pdf = await readFile(await (await file).path(), 'latin1');

    expect(pdf).toContain('/MediaBox [0 0 ' + dimensions + ']');
  };

  try {
    await page.goto('/settings?settingsTab=features');
    await page.getByLabel('Products List', { exact: true }).click();
    const saved = page.waitForResponse(r => r.url().endsWith('/api/settings/smart') && r.request().method() === 'PUT');

    await page.getByRole('option', { name: savedLabel, exact: true }).click();
    expect((await saved).status()).toBe(200);
    await page.goto('/reports?reportId=inventory_valuation');
    const dialog = page.getByRole('dialog');
    const preset = dialog.getByRole('combobox', { name: 'Report', exact: true });
    const paper = dialog.getByLabel('PDF paper size', { exact: true });

    await expect(preset).toBeVisible();
    await expect(paper).toHaveCount(0);
    await preset.fill('Products List');
    await page.getByRole('option', { name: 'Products List', exact: true }).click();
    await expect(paper).toContainText(savedLabel);
    await exportPdf(savePortrait ? '595.28 841.89' : '1190.55 841.89');
    await paper.click();
    await page.getByRole('option', { name: 'A4 landscape', exact: true }).click();
    await exportPdf('841.89 595.28');
    const settings = await (await request.get('/api/settings/smart')).json();

    expect(settings.preferences.productsListPaper).toBe(savePortrait ? 'a4Portrait' : 'a3Landscape');
    guard.assertClean();
  } finally {
    await request.put('/api/settings/smart', { data: { preferences: { productsListPaper: original } } });
  }
});
