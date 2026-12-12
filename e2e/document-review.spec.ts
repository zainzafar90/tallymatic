import { expect, test, type APIRequestContext } from '@playwright/test';
import { createSalesPipelineDoc } from '../apps/api/src/modules/sales/sales-pipeline.service.js';
import { createPurchaseOrder } from '../apps/api/src/modules/purchases/purchase-order.service.js';
import { todayPktIsoDate } from '../apps/web/src/app/format-date.js';
import { attachBrowserErrorGuards, getActiveOrgId, getE2eAppDb } from './e2e-helpers.js';

async function reviewFixture(request: APIRequestContext, type: 'SQ' | 'PO' | 'SO', suffix: string) {
  const db = getE2eAppDb();
  const organizationId = await getActiveOrgId(request);
  const overview = await (await request.get('/api/governance/overview')).json();
  const role = overview.roles.find((row: { name: string }) => /manager/i.test(row.name)) ?? overview.roles[0];
  const member = await request.post('/api/governance/members', {
    data: { name: 'Adeel ' + suffix, email: 'review' + suffix + '@example.test', roleId: role.id },
  });
  const part = await request.post('/api/masters/products', {
    data: { code: 'REV-' + suffix, name: 'Cable reel', salePriceMajor: '120.50', purchaseCostMajor: '60.25' },
  });
  const party = await request.post('/api/masters/' + (type === 'PO' ? 'suppliers' : 'customers'), {
    data: { businessName: 'Harbour Supply ' + suffix },
  });

  for (const result of [member, part, party]) {
    expect(result.status(), await result.text()).toBe(201);
  }

  const actorId = (await member.json()).member.userId as string;
  const productId = (await part.json()).product.id as string;
  const args = { organizationId, actorId, requestApproval: true };
  const day = todayPktIsoDate();

  if (type === 'PO') {
    const supplierId = (await party.json()).supplier.id as string;
    const { purchaseOrder } = await createPurchaseOrder(db, {
      ...args, supplierId, orderDate: day, lines: [{ productId, qty: 2, unitCostMajor: '60.25' }],
    });

    return purchaseOrder.poNumber;
  }

  const customerId = (await party.json()).customer.id as string;
  const { document } = await createSalesPipelineDoc(db, {
    ...args, docType: type, customerId, docDate: day, lines: [{ productId, qty: 2, taxPct: 0, itemDiscountPct: 0 }],
  });

  return document.docNumber;
}

for (const width of [1440, 375]) {
  test('review and confirm Customer acceptance independently at ' + width, async ({ request, page }, info) => {
    const guard = attachBrowserErrorGuards(page);
    const number = await reviewFixture(request, 'SQ', 'Q' + width);
    const decisions: string[] = [];

    await page.setViewportSize({ width, height: width === 375 ? 820 : 900 });
    await page.emulateMedia({ colorScheme: width === 375 ? 'dark' : 'light' });
    await page.route('**/api/document-reviews/**', async route => {
      if (route.request().method() === 'POST') {
        decisions.push(route.request().postData() ?? '');
        await new Promise(resolve => setTimeout(resolve, 240));
      }

      await route.continue();
    });
    await page.goto('/sales/quotations?q=' + number);

    const row = page.getByRole('row').filter({ hasText: number });
    const open = row.getByRole('button', { name: 'Review document' });
    const dialog = page.getByRole('dialog', { name: 'Review document' });

    await expect(row).toContainText('Pending approval');
    await open.press('Enter');
    await expect(dialog).toContainText('Cable reel');
    await expect(dialog).toContainText('PKR 241.00');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await open.click();
    await dialog.getByRole('button', { name: 'Approve', exact: true }).click();
    await page.screenshot({ path: info.outputPath('orders-review-' + width + '.png') });
    await dialog.getByRole('button', { name: 'Confirm approval' }).dblclick();
    await expect(dialog).toHaveCount(0);
    await expect(row).toContainText('Awaiting acceptance');
    expect(decisions).toHaveLength(1);
    await page.mouse.move(8, 8);
    await expect(page.getByText('Review saved', { exact: true })).toHaveCount(0);
    await open.click();

    const accept = dialog.getByRole('button', { name: 'Record Customer acceptance' });

    await expect(accept).toBeDisabled();
    const refusal = dialog.getByRole('checkbox', { name: 'Record Customer refusal' });

    await refusal.check();
    await expect(dialog.getByLabel('Reason for rejection')).toBeVisible();
    await refusal.uncheck();
    await dialog.getByLabel('Customer confirmation reference').fill('Signed copy 24');
    await page.screenshot({ path: info.outputPath('orders-accept-' + width + '.png') });
    await accept.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(row).toContainText('Accepted');
    await page.reload();
    await expect(row).toContainText('Accepted');
    expect(decisions).toHaveLength(2);
    await open.click();
    await expect(dialog).toContainText('Signed copy 24');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    guard.assertClean();
  });
}

test('Purchase Orders require a rejection reason and preserve it on reload', async ({ request, page }, info) => {
  const guard = attachBrowserErrorGuards(page);
  const number = await reviewFixture(request, 'PO', 'P1');

  await page.goto('/purchases/orders?q=' + number);

  const row = page.getByRole('row').filter({ hasText: number });
  const open = row.getByRole('button', { name: 'Review document' });
  const dialog = page.getByRole('dialog', { name: 'Review document' });

  await open.click();
  await expect(dialog).toContainText('PKR 120.50');
  await dialog.getByRole('button', { name: 'Reject', exact: true }).click();

  const reason = dialog.getByLabel('Reason for rejection');
  const submit = dialog.getByRole('button', { name: 'Confirm rejection' });

  await reason.fill('  ');
  await expect(submit).toBeDisabled();
  await reason.fill('A'.repeat(600));
  await expect(reason).toHaveValue('A'.repeat(500));
  await reason.fill('Supplier revised the lead time');
  await page.screenshot({ path: info.outputPath('orders-reject-1440.png') });
  await submit.click();
  await expect(row).toContainText('Rejected');
  await page.reload();
  await open.click();
  await expect(dialog).toContainText('Supplier revised the lead time');
  await expect(submit).toHaveCount(0);
  guard.assertClean();
});

test('Sales Order review retries a failed read and request approval is optional', async ({ request, page }) => {
  const guard = attachBrowserErrorGuards(page);
  const number = await reviewFixture(request, 'SO', 'S1');

  await page.route('**/api/document-reviews/SO/**', route => route.fulfill({
    status: 409, json: { error: 'Please retry' },
  }), { times: 1 });
  await page.goto('/sales/orders?q=' + number);
  await page.getByRole('button', { name: 'Review document' }).click();

  const dialog = page.getByRole('dialog', { name: 'Review document' });

  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(dialog).toContainText('Cable reel');
  await page.keyboard.press('Escape');
  await page.goto('/sales/quotations/edit');

  const option = page.getByRole('checkbox', { name: /Request approval before processing/ });

  await expect(option).not.toBeChecked();
  await option.check();
  await expect(page.getByText(/different member with approval rights/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve & Post' })).toHaveCount(0);
  guard.assertClean({ allowHttpStatuses: [409] });
});
