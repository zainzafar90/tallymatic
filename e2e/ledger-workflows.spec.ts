import { expect, test } from '@playwright/test';
import { assertE2eTenantInvariants, attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

function pktYearMonth(offsetMonths = 0): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date()).split('-').map(Number);
  const dt = new Date(Date.UTC(parts[0] || 2026, (parts[1] || 1) - 1 + offsetMonths, 1));

  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

function pktDisplayDate(ym: string, day: string): string {
  const [year, month] = ym.split('-');

  return `${day}-${month}-${year}`;
}

test.describe('Customer & Supplier Ledger naming, current-month default, and payments', () => {
  const suffix = `L${String(Date.now()).slice(-5)}`;
  const customerName = `E2E Ledger Customer ${suffix}`;
  const supplierName = `E2E Ledger Supplier ${suffix}`;
  let customerId = '';
  let supplierId = '';
  let publicToken = '';
  const thisMonth = pktYearMonth(0);
  const prevMonth = pktYearMonth(-1);

  test.beforeAll(async ({ request }) => {
    await enableModulesForE2e(request);

    const post201 = async <T>(path: string, data: unknown, key?: string): Promise<T> => {
      const res = await request.post(path, { headers: key ? { 'Idempotency-Key': key } : undefined, data });

      expect(res.status(), await res.text()).toBe(201);

      return (await res.json()) as T;
    };

    const ovRes = await request.get('/api/purchases/overview?limit=5');

    expect(ovRes.ok()).toBe(true);
    const productId = ((await ovRes.json()) as { products: Array<{ id: string }> }).products[0]?.id ?? '';

    expect(productId).toBeTruthy();

    supplierId = (await post201<{ supplier: { id: string } }>('/api/masters/suppliers', {
      accountNumber: `LSUP-${suffix}`, businessName: supplierName, termDays: 30,
    })).supplier.id;

    const createdCust = await post201<{ customer: { id: string; liveKhataToken?: string | null } }>('/api/masters/customers', {
      accountNumber: `LCUS-${suffix}`, businessName: customerName, phone: '03009991122', termDays: 30, portalEnabled: true,
    });

    customerId = createdCust.customer.id;
    publicToken = createdCust.customer.liveKhataToken ?? '';

    await post201('/api/purchases/bills', {
      supplierId, billDate: `${prevMonth}-12`, lines: [{ productId, qty: 10, unitCostMajor: '500', taxRatePct: 0 }],
    }, `e2e-lgr-vi-prev-${suffix}`);
    await post201('/api/purchases/bills', {
      supplierId, billDate: `${thisMonth}-02`, lines: [{ productId, qty: 2, unitCostMajor: '500', taxRatePct: 0 }],
    }, `e2e-lgr-vi-curr-${suffix}`);
    await post201('/api/sales/invoices', {
      customerId, invoiceDate: `${prevMonth}-15`, lines: [{ productId, qty: 2, unitPriceMajor: '1500', taxRatePct: 0 }],
    }, `e2e-lgr-si-prev-${suffix}`);
    await post201('/api/sales/invoices', {
      customerId, invoiceDate: `${thisMonth}-03`, lines: [{ productId, qty: 1, unitPriceMajor: '1500', discountPct: 10, taxRatePct: 10 }],
    }, `e2e-lgr-si-curr-${suffix}`);
  });

  test('1. English sidebar uses Ledger -> Customers / Suppliers and titles show Customer Ledger & Supplier Ledger', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    const ledgerGroup = page.locator('[data-sidebar-group="khata"]');

    await expect(ledgerGroup.locator('> button')).toHaveText(/Ledger/);
    await ledgerGroup.locator('> button').click();

    const customersNav = ledgerGroup.getByRole('button', { name: 'Customers', exact: true });
    const suppliersNav = ledgerGroup.getByRole('button', { name: 'Suppliers', exact: true });

    await expect(customersNav).toBeVisible();
    await expect(suppliersNav).toBeVisible();

    await customersNav.click();
    await expect(page.getByRole('heading', { name: 'Customer Ledger', exact: true })).toBeVisible();

    await suppliersNav.click();
    await expect(page.getByRole('heading', { name: 'Supplier Ledger', exact: true })).toBeVisible();
    guard.assertClean();
  });

  test('2. Customer Ledger defaults to Latest 50, filters This Month with Brought Forward, and records payment', async ({ page, request }) => {
    const guard = attachBrowserErrorGuards(page);
    const timelineRequests: string[] = [];
    const detailRequests: string[] = [];

    page.on('request', (req) => {
      if (req.url().includes(`/api/khata/customers/${customerId}/timeline`)) {
        timelineRequests.push(req.url());
      } else if (req.url().endsWith(`/api/khata/customers/${customerId}`)) {
        detailRequests.push(req.url());
      }
    });

    await page.goto(`/khata?party=${encodeURIComponent(customerId)}`);
    await expect(page.getByRole('heading', { name: 'Customer Ledger', exact: true })).toBeVisible();

    const historyCard = page
      .locator('section > div')
      .filter({ has: page.getByRole('heading', { name: /^Account history/ }) })
      .first();

    const currDateDisplay = pktDisplayDate(thisMonth, '03');
    const prevDateDisplay = pktDisplayDate(prevMonth, '15');

    await expect(historyCard.getByRole('heading', { name: 'Account history (2)' })).toBeVisible();
    await expect(historyCard.getByText(new RegExp(currDateDisplay))).toBeVisible();
    await expect(historyCard.getByText(new RegExp(prevDateDisplay))).toBeVisible();

    expect(timelineRequests.some((url) => url.includes('limit=50'))).toBe(true);
    expect(detailRequests.length).toBeGreaterThan(0);

    await historyCard.getByRole('button', { name: 'This Month', exact: true }).click();
    await expect(historyCard.getByRole('heading', { name: 'Account history (1)' })).toBeVisible();
    await expect(historyCard.getByText('Brought forward')).toBeVisible();
    await expect(historyCard.getByText(new RegExp(prevDateDisplay))).toHaveCount(0);
    expect(timelineRequests.some((url) => url.includes(`fromDate=${thisMonth}-01`))).toBe(true);

    await historyCard.getByRole('button', { name: 'Latest 50', exact: true }).click();
    await expect(historyCard.getByRole('heading', { name: 'Account history (2)' })).toBeVisible();

    await page.getByRole('button', { name: 'Receive Payment' }).first().click();
    const dialog = page.getByRole('dialog');

    await dialog.getByLabel(/^Amount$/i).fill('500');
    await dialog.getByRole('button', { name: 'Receive Payment' }).click();
    await expect(page.getByText(/Posted payment receipt:/i)).toBeVisible({ timeout: 15_000 });
    await expect(historyCard.getByRole('heading', { name: 'Account history (3)' })).toBeVisible();

    guard.assertClean();
    await assertE2eTenantInvariants(request, 'e2e-ledger-receive-payment');
  });

  test('3. Customer & Supplier statement modals default to current month and Public Statement link loads', async ({ page }) => {
    const guard = attachBrowserErrorGuards(page);
    const statementUrls: string[] = [];

    page.on('request', (req) => {
      if (req.url().includes('/statement')) {
        statementUrls.push(req.url());
      }
    });

    await page.goto(`/khata?party=${encodeURIComponent(customerId)}`);
    await page.getByRole('button', { name: 'Monthly Ledger' }).click();
    const custDialog = page.getByRole('dialog');

    const currDateDisplay = pktDisplayDate(thisMonth, '03');
    const prevDateDisplay = pktDisplayDate(prevMonth, '15');

    await expect(custDialog.getByText('Brought Forward')).toBeVisible();
    await expect(custDialog.getByText(currDateDisplay).first()).toBeVisible();
    await expect(custDialog.getByText(prevDateDisplay)).toHaveCount(0);
    await expect(custDialog.getByText('Current open by Business Unit')).toHaveCount(0);
    const detail = custDialog.getByText('1 × 1,500.00 - 150.00 discount + 135.00 tax = 1,485.00');

    await expect(detail).toBeVisible();
    await custDialog.getByRole('button', { name: 'Detailed (Items)' }).click();
    await expect(detail).toHaveCount(0);
    await custDialog.getByRole('button', { name: 'Detailed (Items)' }).click();
    await expect(detail).toBeVisible();
    await expect(custDialog.locator('thead th').first()).toHaveCSS('position', 'sticky');
    expect(statementUrls.some((u) => u.includes(`/customers/${customerId}/statement`) && u.includes(`fromDate=${thisMonth}-01`))).toBe(true);

    await custDialog.getByRole('button', { name: 'All Time', exact: true }).click();
    await expect(custDialog.getByText(prevDateDisplay).first()).toBeVisible();
    await expect(custDialog.getByText('Current open by Business Unit')).toBeVisible();
    await page.keyboard.press('Escape');

    await page.goto('/purchases/suppliers');
    await expect(page.getByRole('heading', { name: 'Supplier Ledger', exact: true })).toBeVisible();
    await page.getByPlaceholder(/Search supplier/i).fill(supplierName);
    await page.getByRole('button', { name: 'Statement' }).first().click();
    const supDialog = page.getByRole('dialog');

    await expect(supDialog.getByText('Balance Brought Forward')).toBeVisible();
    await expect(supDialog.getByText('5,000.00').first()).toBeVisible();
    expect(statementUrls.some((u) => u.includes(`/suppliers/${supplierId}/statement`) && u.includes(`fromDate=${thisMonth}-01`))).toBe(true);

    await supDialog.getByRole('button', { name: 'All Time', exact: true }).click();
    await expect(supDialog.locator('tbody tr')).toHaveCount(2);
    await page.keyboard.press('Escape');

    /* Verify dark mode and phone viewport on Customer Ledger */
    await page.goto(`/khata?party=${encodeURIComponent(customerId)}`);
    await page.getByRole('button', { name: 'Toggle dark mode' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(page.getByRole('heading', { name: 'Customer Ledger', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Toggle dark mode' }).click();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('button', { name: 'Ledger' })).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });

    if (publicToken) {
      await page.goto(`/khata/${encodeURIComponent(publicToken)}`);
      await expect(page.getByText(customerName)).toBeVisible();
      await expect(page.getByText('Verified Live Statement')).toBeVisible();
    }

    guard.assertClean();
  });
});
