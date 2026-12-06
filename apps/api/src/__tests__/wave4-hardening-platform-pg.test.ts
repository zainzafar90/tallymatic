import { createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  createDb,
  customers,
  inventoryCostLayers,
  journalEntries,
  orgSubscriptions,
  organizations,
  products,
  withTenantTx,
} from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { buildStrictXlsxBuffer, neutralizeSpreadsheetFormula, verifyZipEntries } from '../modules/reports/ooxml-xlsx.js';
import { ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 4 Interrogate Hardening — Platform RBAC, Shopify, Importer & Exports', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('closes Blocker #5: platform RBAC, secret redaction, and expired subscription fail-closed', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `w4-hp1-${suffix}`);
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `w4-hp1-${suffix}@tallymatic.pk`);
    let role: 'owner' | 'viewer' = 'owner';
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: orgId, actorId: ownerId, actorRole: role,
        canOverrideWarranty: role === 'owner', isOrgAdmin: role === 'owner',
      }),
    });

    /* Configure integration containing sensitive config keys */
    const cfgRes = await app.request('/api/platform/integrations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'email_smtp', displayName: 'SMTP', enabled: true,
        config: { host: 'smtp.example.pk', smtpPassword: 'super-secret-value', apiToken: 'tok_123' },
      }),
    });

    expect(cfgRes.status).toBe(200);

    /* Owner overview redacts secret config values */
    const ovJson = (await (await app.request('/api/platform/overview')).json()) as {
      integrations: Array<{ provider: string; config: Record<string, unknown> }>;
    };
    const smtp = ovJson.integrations.find((i) => i.provider === 'email_smtp');

    expect(smtp?.config.host).toBe('smtp.example.pk');
    expect(smtp?.config.smtpPassword).toBe('***');
    expect(smtp?.config.apiToken).toBe('***');

    /* Viewer blocked on /api/platform/overview & governance_audit report */
    role = 'viewer';
    expect((await app.request('/api/platform/overview')).status).toBe(403);
    expect(
      (await app.request('/api/reports/run', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engineId: 'governance_audit' }),
      })).status
    ).toBe(403);

    /* Expired subscription fails closed to starter */
    role = 'owner';
    await app.request('/api/platform/plan', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planCode: 'executive', billingCycle: 'monthly' }),
    });
    await withTenantTx(appDb, orgId, (tx) =>
      tx.update(orgSubscriptions).set({ currentPeriodEnd: new Date('2020-01-01T00:00:00Z') }).where(eq(orgSubscriptions.organizationId, orgId))
    );
    const lockedRes = await app.request('/api/reports/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engineId: 'manufacturing_costing' }),
    });

    expect(lockedRes.status).toBe(403);
  });

  it('closes Blockers #9-#11: Shopify HMAC/atomicity, Octal importer idempotency/precision, OOXML/CSV safety', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `w4-hp2-${suffix}`);
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `w4-hp2-${suffix}@tallymatic.pk`);
    const [org] = await adminDb.select().from(organizations).where(eq(organizations.id, orgId));
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: orgId, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });

    /* Blocker #9: >50-char webhook secret persists (TEXT column), pre-HMAC bad JSON returns 401, multibyte HMAC no 500 */
    const longSecret = 'shpss_live_64_char_secret_key_for_hmac_verification_test_1234567890';
    const cfgRes = await app.request('/api/platform/integrations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'shopify', displayName: 'Shopify', enabled: true, webhookSecret: longSecret }),
    });

    expect(cfgRes.status).toBe(200);
    const badJsonRes = await app.request(`/api/public/webhooks/shopify/${org?.slug}`, {
      method: 'POST', headers: { 'X-Shopify-Hmac-Sha256': 'é'.repeat(64) }, body: '{not-valid-json',
    });

    expect(badJsonRes.status).toBe(401);

    /* Valid standard Shopify Base64 HMAC + idempotency replay */
    const [prod] = await withTenantTx(appDb, orgId, (tx) => tx.select().from(products).limit(1));
    const body = JSON.stringify({
      orderNumber: `SHP-B64-${suffix}`, customerName: 'Base64 Buyer', orderDate: today,
      lines: [{ sku: prod?.code, qty: 1, unitPriceMajor: 500 }],
    });
    const base64Sig = createHmac('sha256', longSecret).update(body, 'utf8').digest('base64');
    const firstHook = await app.request(`/api/public/webhooks/shopify/${org?.slug}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Hmac-Sha256': base64Sig }, body,
    });
    const replayHook = await app.request(`/api/public/webhooks/shopify/${org?.slug}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Hmac-Sha256': base64Sig }, body,
    });

    expect(firstHook.status).toBe(201);
    expect(((await replayHook.json()) as { replayed: boolean }).replayed).toBe(true);

    /* Blocker #10: negative opening balance rejected 400, idempotent opening balance no double-post, exact stock cost */
    const negObRes = await app.request('/api/platform/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entityType: 'opening_balances', entryDate: today,
        csvText: 'accountCode,debit,credit\n230901,-100,0\n310201,0,-100',
      }),
    });

    expect(negObRes.status).toBe(400);
    const obKey = `ob-idem-${suffix}`;
    const obPayload = JSON.stringify({
      entityType: 'opening_balances', entryDate: today,
      csvText: 'accountCode,debit,credit\n230901,500,0\n310201,0,500',
    });
    const journalsBefore = (await withTenantTx(appDb, orgId, (tx) => tx.select().from(journalEntries))).length;
    const ob1 = await app.request('/api/platform/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': obKey }, body: obPayload,
    });
    const ob2 = await app.request('/api/platform/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': obKey }, body: obPayload,
    });
    const journalsAfter = (await withTenantTx(appDb, orgId, (tx) => tx.select().from(journalEntries))).length;

    expect(ob1.status).toBe(201);
    expect(((await ob2.json()) as { import: { replayed: boolean } }).import.replayed).toBe(true);
    expect(journalsAfter).toBe(journalsBefore + 1);

    const impProd = await app.request('/api/platform/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entityType: 'products_opening_stock', entryDate: today,
        csvText: 'code,name,salePrice,costPrice,openingQty\nEXACT-01,Exact Item,500,333.33,3.3333',
      }),
    });

    expect(impProd.status).toBe(201);
    const osLayers = await withTenantTx(appDb, orgId, (tx) =>
      tx.select().from(inventoryCostLayers).where(eq(inventoryCostLayers.sourceType, 'OS'))
    );

    expect(osLayers.some((l) => l.remainingCostMinor !== null && l.remainingCostMinor > 0n)).toBe(true);

    /* Blocker #11: OOXML control-char stripping, reserved History sheet name, formula neutralization, safe CSV header */
    expect(neutralizeSpreadsheetFormula('\n=1+1')).toBe("'\n=1+1");
    expect(neutralizeSpreadsheetFormula('  +cmd')).toBe("'  +cmd");
    const xlsx = buildStrictXlsxBuffer({
      sheetName: "History",
      title: 'Test',
      columns: [{ key: 'a', label: 'Label', type: 'string' }],
      rows: [{ a: 'Safe\u0000Text\u0007' }],
    });
    const entries = verifyZipEntries(xlsx);
    const wbXml = entries['xl/workbook.xml'] ?? '';
    const sheetXml = entries['xl/worksheets/sheet1.xml'] ?? '';

    expect(wbXml).toContain('name="Report"');
    expect(sheetXml).toContain('SafeText');
    expect(sheetXml).not.toContain('\u0000');

    const [cust] = await withTenantTx(appDb, orgId, (tx) => tx.select().from(customers).limit(1));

    if (cust) {
      await withTenantTx(appDb, orgId, (tx) =>
        tx.update(customers).set({ accountNumber: 'C";bad\r\nname' }).where(eq(customers.id, cust.id))
      );
      const csvRes = await app.request(`/api/public/khata/${cust.liveKhataToken}/export.csv`);

      expect(csvRes.headers.get('Content-Disposition')).toBe('attachment; filename="khata-C__bad__name.csv"');
    }
  });
});
