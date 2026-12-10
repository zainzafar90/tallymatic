import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

function sendJson(app: ReturnType<typeof createApp>, method: 'POST' | 'PATCH', path: string, body: unknown, idemKey?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  if (idemKey) {
    headers['Idempotency-Key'] = idemKey;
  }

  return app.request(path, { method, headers, body: JSON.stringify(body) });
}

async function assertValidPdf(res: Response, expectedFilePart: string, expectAttachment = false) {
  expect(res.status, `PDF failed with ${res.status}`).toBe(200);
  expect(res.headers.get('content-type')).toContain('application/pdf');
  expect(res.headers.get('cache-control')).toContain('no-store');
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  const disp = res.headers.get('content-disposition') ?? '';
  expect(disp).toContain(expectAttachment ? 'attachment' : 'inline');
  expect(disp).toContain(expectedFilePart);
  const bytes = Buffer.from(await res.arrayBuffer());
  expect(bytes.length).toBeGreaterThan(800);
  expect(bytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  expect(bytes.subarray(bytes.length - 20).toString('latin1')).toContain('%%EOF');

  return bytes;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Real Backend-Generated Vector PDF Engine', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('generates vector PDFs for SI (5 templates), SR, VI, VP, Customer & Supplier Statements with RLS isolation', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org: orgA } = await bootstrapTenantOrg(adminDb, { name: `PDF Shop A ${suffix}`, slug: `f2-a-${suffix}` });
    const { org: orgB } = await bootstrapTenantOrg(adminDb, { name: `PDF Shop B ${suffix}`, slug: `f2-b-${suffix}` });
    const ownerA = await ensureOrgOwnerUser(adminDb, orgA.id, `f2-a-${suffix}@tezaccount.pk`);
    const ownerB = await ensureOrgOwnerUser(adminDb, orgB.id, `f2-b-${suffix}@tezaccount.pk`);

    const makeApp = (orgId: string, actorId: string, actorRole: 'owner' | 'clerk' = 'owner') =>
      createApp({
        db: appDb,
        adminDb,
        resolveSession: async () => ({
          organizationId: orgId, actorId, actorRole, canOverrideWarranty: actorRole === 'owner', isOrgAdmin: actorRole === 'owner',
        }),
      });

    const appA = makeApp(orgA.id, ownerA, 'owner');
    const appAClerk = makeApp(orgA.id, ownerA, 'clerk');
    const appB = makeApp(orgB.id, ownerB, 'owner');

    /* Configure Company Profile letterhead + FBR sandbox */
    const profRes = await sendJson(appA, 'PATCH', '/api/settings/organization', {
      name: 'Al-Noor Mobile Wholesale', legalName: 'Al-Noor Traders Pvt Ltd', ntn: '4123456-7',
      stn: '3277876123456', phone: '0300-4112233', address: 'Shop 14, Hall Road, Lahore',
      fiscalMode: 'sandbox', fbrPosId: 'POS-LHR-9900',
    });
    expect(profRes.status).toBe(200);

    /* Seed business unit, supplier, customer, and product */
    const unitRes = await sendJson(appA, 'POST', '/api/masters/business-units', {
      code: 'MOB', name: 'Mobiles Division', priorityRank: 1,
    });
    expect(unitRes.status, await unitRes.clone().text()).toBe(201);
    const sup = (await (await sendJson(appA, 'POST', '/api/masters/suppliers', {
      businessName: 'Shenzhen Displays Co', phone: '0321-5551122', termDays: 30,
    })).json()) as { supplier: { id: string } };
    const cust = (await (await sendJson(appA, 'POST', '/api/masters/customers', {
      businessName: 'Bilal Mobile Center', phone: '0300-9998877', termDays: 15,
    })).json()) as { customer: { id: string } };
    const prod = (await (await sendJson(appA, 'POST', '/api/masters/products', {
      code: `OLED-${suffix.slice(-5)}`, name: 'Samsung A54 OLED Panel', purchaseCostMajor: '6500', salePriceMajor: '8500',
    })).json()) as { product: { id: string } };

    /* Post VI -> VP -> SI -> SR */
    const billRes = await sendJson(appA, 'POST', '/api/purchases/bills', {
      supplierId: sup.supplier.id, billDate: today,
      lines: [{ productId: prod.product.id, qty: 10, unitCostMajor: '6500', taxRatePct: 0 }],
    }, `f2-vi-${suffix}`);
    expect(billRes.status, await billRes.clone().text()).toBe(201);
    const bill = (await billRes.json()) as { bill: { id: string; billNumber: string } };

    const payRes = await sendJson(appA, 'POST', '/api/purchases/payments', {
      supplierId: sup.supplier.id, paymentDate: today, bankAccountCode: '230902', amountMajor: '30000',
    }, `f2-vp-${suffix}`);
    expect(payRes.status, await payRes.clone().text()).toBe(201);
    const pay = (await payRes.json()) as { payment: { id: string; voucherNo: string } };

    const invRes = await sendJson(appA, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: today,
      lines: [{ productId: prod.product.id, qty: 4, unitPriceMajor: '8500', taxRatePct: 0 }],
    }, `f2-si-${suffix}`);
    expect(invRes.status, await invRes.clone().text()).toBe(201);
    const inv = (await invRes.json()) as { invoiceId: string; invoiceNumber: string };

    const rcpRes = await sendJson(appA, 'POST', '/api/sales/tranches', {
      customerId: cust.customer.id, invoiceId: inv.invoiceId, paymentDate: today,
      amountMajor: '20000', paymentMode: 'cash', bankAccountCode: '230901', allocationMode: 'pro_rata',
    }, `f2-sr-${suffix}`);
    expect(rcpRes.status, await rcpRes.clone().text()).toBe(201);
    const rcp = (await rcpRes.json()) as { receiptId: string; voucherNo: string };

    /* Verify all 5 Invoice PDF templates + single-page A4 + 80mm roll width + download attachment */
    const a4Bytes = await assertValidPdf(await appA.request(`/api/sales/invoices/${inv.invoiceId}/pdf?template=a4`), inv.invoiceNumber);
    expect(a4Bytes.toString('latin1')).toContain('/Count 1');
    const miniBytes = await assertValidPdf(
      await appA.request(`/api/sales/invoices/${inv.invoiceId}/pdf?template=mini80mm&download=1`),
      inv.invoiceNumber,
      true
    );
    expect(miniBytes.toString('latin1')).toContain('226.77');
    expect(miniBytes.toString('latin1')).toContain('/Count 1');
    const urduBytes = await assertValidPdf(await appA.request(`/api/sales/invoices/${inv.invoiceId}/pdf?template=urdu`), inv.invoiceNumber);
    const urduText = [...urduBytes.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)]
      .map((m) => inflateSync(Buffer.from(m[1] ?? '', 'latin1')).toString('latin1'))
      .join('\n');
    const urduShown = [...urduText.matchAll(/\[([^\]]*)\] TJ/g)]
      .map((m) => [...(m[1] ?? '').matchAll(/<([0-9a-f]+)>/gi)].map((h) => Buffer.from(h[1] ?? '', 'hex').toString('latin1')).join(''))
      .join('\n');

    expect(urduShown).toContain('Tareekh / Date');
    expect(urduBytes.toString('latin1')).not.toMatch(/Naskh/);
    await assertValidPdf(await appA.request(`/api/sales/invoices/${inv.invoiceId}/pdf?template=delivery_note`), inv.invoiceNumber);
    await assertValidPdf(await appA.request(`/api/sales/invoices/${inv.invoiceId}/pdf?template=journal_fifo`), inv.invoiceNumber);

    /* Reject invalid template, inverted date range, and clerk cost/margin access */
    expect((await appA.request(`/api/sales/invoices/${inv.invoiceId}/pdf?template=invalid_tpl`)).status).toBe(400);
    expect((await appA.request(`/api/sales/customers/${cust.customer.id}/statement/pdf?fromDate=2026-12-10&toDate=2026-12-01`)).status).toBe(400);
    expect((await appAClerk.request(`/api/sales/invoices/${inv.invoiceId}/pdf?template=journal_fifo`)).status).toBe(403);
    expect((await appAClerk.request(`/api/purchases/bills/${bill.bill.id}/pdf`)).status).toBe(403);
    const clerkDetail = (await (await appAClerk.request(`/api/sales/invoices/${inv.invoiceId}/detail`)).json()) as { fifoConsumptions: unknown[] };
    expect(clerkDetail.fifoConsumptions).toHaveLength(0);

    /* Receipt, Bill, Payment & Party Statement PDFs + detail JSON endpoints */
    expect((await appA.request(`/api/sales/receipts/${rcp.receiptId}/detail`)).status).toBe(200);
    await assertValidPdf(await appA.request(`/api/sales/receipts/${rcp.receiptId}/pdf?template=a4`), rcp.voucherNo);
    await assertValidPdf(await appA.request(`/api/sales/receipts/${rcp.receiptId}/pdf?template=mini80mm`), rcp.voucherNo);
    await assertValidPdf(await appA.request(`/api/sales/customers/${cust.customer.id}/statement/pdf?fromDate=${today}&toDate=${today}`), 'statement');

    expect((await appA.request(`/api/purchases/bills/${bill.bill.id}/detail`)).status).toBe(200);
    await assertValidPdf(await appA.request(`/api/purchases/bills/${bill.bill.id}/pdf?template=a4`), bill.bill.billNumber);
    await assertValidPdf(await appA.request(`/api/purchases/bills/${bill.bill.id}/pdf?template=mini80mm`), bill.bill.billNumber);
    expect((await appA.request(`/api/purchases/payments/${pay.payment.id}/detail`)).status).toBe(200);
    await assertValidPdf(await appA.request(`/api/purchases/payments/${pay.payment.id}/pdf?template=a4`), pay.payment.voucherNo);
    expect((await appA.request(`/api/purchases/suppliers/${sup.supplier.id}/statement`)).status).toBe(200);
    await assertValidPdf(await appA.request(`/api/purchases/suppliers/${sup.supplier.id}/statement/pdf`), 'statement');

    /* Cross-tenant isolation: Org B cannot read Org A's PDFs */
    expect((await appB.request(`/api/sales/invoices/${inv.invoiceId}/pdf`)).status).toBe(404);
    expect((await appB.request(`/api/purchases/bills/${bill.bill.id}/pdf`)).status).toBe(404);
    expect((await appB.request(`/api/sales/customers/${cust.customer.id}/statement/pdf`)).status).toBe(404);
  });
});
