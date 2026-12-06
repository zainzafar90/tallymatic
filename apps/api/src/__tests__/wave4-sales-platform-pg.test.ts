import { createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, customers, organizations, products, withTenantTx } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 4 Slice 4.3–4.4 — Sales Pipeline, Sales Credit, Octal Importer, Shopify & Portal', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('executes SQ->SO->GDN->SI + SC, Octal CSV imports, HMAC Shopify webhook, and public portal CSV + payment proof', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `w4-plat-${suffix}`);
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `w4-plat-${suffix}@tallymatic.pk`);
    const [org] = await adminDb.select().from(organizations).where(eq(organizations.id, orgId));
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: orgId,
        actorId: ownerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      }),
    });

    const [cust] = await withTenantTx(appDb, orgId, (tx) => tx.select().from(customers));
    const [prod] = await withTenantTx(appDb, orgId, (tx) => tx.select().from(products));

    /* 1. SQ -> SO -> GDN -> SI -> SC */
    const sqRes = await app.request('/api/sales/pipeline', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docType: 'SQ',
        customerId: cust?.id,
        docDate: today,
        lines: [{ productId: prod?.id, qty: 2, unitPriceMajor: 1000, itemDiscountPct: 5, taxPct: 18 }],
      }),
    });
    const sqText = await sqRes.text();
    expect(sqRes.status, sqText).toBe(201);
    const sqJson = JSON.parse(sqText) as { document: { id: string } };

    const soRes = await app.request(`/api/sales/quotes/${sqJson.document.id}/convert`, { method: 'POST', body: '{}' });
    expect(soRes.status).toBe(201);
    const soJson = (await soRes.json()) as { order: { id: string } };

    const gdnRes = await app.request(`/api/sales/orders/${soJson.order.id}/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ docDate: today }),
    });
    expect(gdnRes.status).toBe(201);

    const invRes = await app.request(`/api/sales/orders/${soJson.order.id}/invoice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invoiceDate: today }),
    });
    expect(invRes.status).toBe(201);
    const invJson = (await invRes.json()) as { invoiceId: string };

    const scRes = await app.request('/api/sales/credits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoiceId: invJson.invoiceId,
        creditDate: today,
        restockType: 'good_stock',
        lines: [{ productId: prod?.id, qty: 1 }],
      }),
    });
    expect(scRes.status).toBe(201);

    /* 2. Octal CSV Data Migration Importer (customers + products opening stock + balanced opening balances) */
    const impCust = await app.request('/api/platform/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entityType: 'customers',
        csvText: 'accountNumber,businessName,phone,discountPct\nCUS-IMP-99,Karachi Solar Hub,+923009998877,5',
      }),
    });
    expect(impCust.status).toBe(201);
    expect(((await impCust.json()) as { import: { importedRows: number } }).import.importedRows).toBe(1);

    const impProd = await app.request('/api/platform/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entityType: 'products_opening_stock',
        entryDate: today,
        csvText: 'code,name,salePrice,costPrice,openingQty\nIMP-CAB-01,DC Solar Cable 6mm,250,180,20',
      }),
    });
    expect(impProd.status).toBe(201);

    const impUnbalanced = await app.request('/api/platform/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entityType: 'opening_balances',
        entryDate: today,
        csvText: 'accountCode,debit,credit\n230901,1000,0\n310201,0,500',
      }),
    });
    expect(impUnbalanced.status).toBe(400);

    const impBalanced = await app.request('/api/platform/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entityType: 'opening_balances',
        entryDate: today,
        csvText: 'accountCode,debit,credit\n230901,1000,0\n310201,0,1000',
      }),
    });
    expect(impBalanced.status).toBe(201);

    /* 3. Shopify HMAC-SHA256 webhook order ingestion + invalid signature rejection */
    const secret = 'shpss_live_super_secret_key';
    const cfgRes = await app.request('/api/platform/integrations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'shopify', displayName: 'Shopify PK', enabled: true, webhookSecret: secret }),
    });
    expect(cfgRes.status).toBe(200);

    const payload = JSON.stringify({
      orderNumber: `SHP-${suffix}`,
      customerName: 'Online Solar Buyer',
      orderDate: today,
      lines: [{ sku: 'IMP-CAB-01', qty: 3, unitPriceMajor: 250 }],
    });
    const badSigRes = await app.request(`/api/public/webhooks/shopify/${org?.slug}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Hmac-Sha256': 'deadbeef' },
      body: payload,
    });
    expect(badSigRes.status).toBe(401);

    const validSig = createHmac('sha256', secret).update(payload).digest('hex');
    const goodSigRes = await app.request(`/api/public/webhooks/shopify/${org?.slug}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Hmac-Sha256': validSig },
      body: payload,
    });
    expect(goodSigRes.status).toBe(201);

    /* 4. Public Khata Portal CSV export + Payment Proof notification */
    const token = cust?.liveKhataToken ?? '';
    const portalCsv = await app.request(`/api/public/khata/${token}/export.csv`);
    expect(portalCsv.status).toBe(200);
    expect(await portalCsv.text()).toContain('Invoice #');

    const proofRes = await app.request(`/api/public/khata/${token}/notify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'jazzcash', referenceNo: 'TID-998877', amountMajor: 5000 }),
    });
    expect(proofRes.status).toBe(201);

    /* 5. Trial Balance strictly balanced across every Wave 4 posting */
    const tbRes = await app.request('/api/accounting/statements?basis=accrual');
    const tb = (await tbRes.json()) as { trialBalance: { isBalanced: boolean } };
    expect(tb.trialBalance.isBalanced).toBe(true);
  });
});
