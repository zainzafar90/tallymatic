import { createHmac } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, customers, orgMemberPolicies, organizations, withTenantTx } from '@tallymatic/db';
import { createApp } from '../app.js';
import { mapRoleCapabilities, type ActorRole } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function req(app: ReturnType<typeof createApp>, method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown, headers?: Record<string, string>) {
  return app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(headers ?? {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Feature #7 — Hall Road Migration Wizard, RBAC, Public Khata, Plan Lockdown & RLS', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('imports Hall Road CSVs with 6.1" quotes, multi-lot OS, COA, price lists, party OBs, and enforces full security/RLS lockdown', async () => {
    const suffix = `${Date.now().toString().slice(-6)}f7`;
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Lock Shop ${suffix}`, slug: `f7-${suffix}` });
    const { org: orgB } = await bootstrapTenantOrg(adminDb, { name: `Other Shop ${suffix}`, slug: `f7b-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `f7-${suffix}@tallymatic.pk`);
    let role: ActorRole = 'owner';
    const app = createApp({
      db: appDb, adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole: role,
        canOverrideWarranty: role === 'owner' || role === 'manager', isOrgAdmin: role === 'owner',
      }),
    });

    /* 1. Seeded role templates map properly (no longer demoted to viewer) */
    expect(mapRoleCapabilities('Counter Cashier').actorRole).toBe('clerk');
    expect(mapRoleCapabilities('Store / Inventory Manager').actorRole).toBe('manager');

    /* 2. Fresh org fails closed to starter & blocks $0 self-service enterprise escalation */
    const cat0 = (await (await req(app, 'GET', '/api/reports/catalog')).json()) as { planCode: string };
    expect(cat0.planCode).toBe('starter');
    expect((await req(app, 'POST', '/api/reports/run', { engineId: 'fixed_assets' })).status).toBe(403);
    expect((await req(app, 'POST', '/api/platform/plan', { planCode: 'enterprise_all_unlocked', billingCycle: 'monthly' })).status).toBe(403);

    /* 3. Hall Road CSV imports: 6.1" inch quotes, PK phone normalization, multi-lot OS, COA, price lists, party OBs */
    expect((await req(app, 'POST', '/api/masters/business-units', { code: 'MOB', name: 'Mobiles', priorityRank: 1 })).status).toBe(201);
    const impCust = await req(app, 'POST', '/api/platform/import', {
      entityType: 'customers', entryDate: '2026-11-01',
      csvText: `accountNo,customerName,phone,discountPct,creditLimit\nCUS-${suffix},Hall Road Buyer,0300-1112233,5%,"PKR 250,000"`,
    }, { 'Idempotency-Key': `f7-c-${suffix}` });
    expect(impCust.status, await impCust.clone().text()).toBe(201);

    const impSup = await req(app, 'POST', '/api/platform/import', {
      entityType: 'suppliers', entryDate: '2026-11-01',
      csvText: `accountNo,supplierName,phone\nSUP-${suffix},Shenzhen Supplier,0321-4445566`,
    }, { 'Idempotency-Key': `f7-s-${suffix}` });
    expect(impSup.status).toBe(201);

    const impCoa = await req(app, 'POST', '/api/platform/import', {
      entityType: 'coa', entryDate: '2026-11-01',
      csvText: 'code,name,category,sectionCode,isBankOrCash\n230955,HBL Hall Road,asset,2309,true',
    }, { 'Idempotency-Key': `f7-coa-${suffix}` });
    expect(impCoa.status, await impCoa.clone().text()).toBe(201);

    /* Multi-lot opening stock with literal 6.1" inch mark inside unquoted field */
    const impProd = await req(app, 'POST', '/api/platform/import', {
      entityType: 'products_opening_stock', entryDate: '2026-11-01',
      csvText: `code,name,salesPrice,costPrice,openingStock,lotCode\nOLED-${suffix},iPhone 15 6.1" OLED,28500,21000,3,LOT-A\nOLED-${suffix},iPhone 15 6.1" OLED,28500,20000,2,LOT-B`,
    }, { 'Idempotency-Key': `f7-p-${suffix}` });
    expect(impProd.status, await impProd.clone().text()).toBe(201);

    const impPl = await req(app, 'POST', '/api/platform/import', {
      entityType: 'price_lists', entryDate: '2026-11-01',
      csvText: `priceListName,productCode,customPrice,overrideDiscounts,customerCode\nWholesale Tier,OLED-${suffix},26500,true,CUS-${suffix}`,
    }, { 'Idempotency-Key': `f7-pl-${suffix}` });
    expect(impPl.status, await impPl.clone().text()).toBe(201);

    /* Raw control account 230201 blocked on generic opening_balances; dedicated party OB works */
    const badTb = await req(app, 'POST', '/api/platform/import', {
      entityType: 'opening_balances', entryDate: '2026-11-01',
      csvText: 'accountCode,debit,credit\n230201,50000,0\n310201,0,50000',
    });
    expect(badTb.status).toBe(400);

    const custOb = await req(app, 'POST', '/api/platform/import', {
      entityType: 'customer_opening_balances', entryDate: '2026-11-01',
      csvText: `accountNumber,amount,dueDate,divisionCode\nCUS-${suffix},50000,2026-11-15,MOB`,
    }, { 'Idempotency-Key': `f7-cob-${suffix}` });
    expect(custOb.status, await custOb.clone().text()).toBe(201);

    const masters = (await (await req(app, 'GET', '/api/masters')).json()) as {
      customers: Array<{ id: string; accountNumber: string; phone: string | null; liveKhataToken: string | null }>;
      products: Array<{ code: string; name: string; stockOnHand: number; purchaseCost: number }>;
    };
    const buyer = masters.customers.find((c) => c.accountNumber === `CUS-${suffix.toUpperCase()}`);
    const oled = masters.products.find((p) => p.code === `OLED-${suffix.toUpperCase()}`);
    expect(buyer?.phone).toBe('+923001112233');
    expect(oled?.name).toBe('iPhone 15 6.1" OLED');
    expect(oled?.stockOnHand).toBe(5);

    /* 4. Shopify webhook isolates customers by external ID — never collides by business name */
    const secret = 'shpss_f7_test_secret_1234567890abcdef';
    await req(app, 'POST', '/api/platform/integrations', { provider: 'shopify', displayName: 'Shopify', enabled: true, webhookSecret: secret });
    const hookBody = JSON.stringify({
      orderNumber: `SHP-${suffix}`, customerExternalId: 'ext-999', customerName: 'Hall Road Buyer',
      orderDate: '2026-11-05', lines: [{ sku: `OLED-${suffix}`, qty: 1, unitPriceMajor: 28500 }],
    });
    const sig = createHmac('sha256', secret).update(hookBody, 'utf8').digest('base64');
    const hookRes = await app.request(`/api/public/webhooks/shopify/${org.slug}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Hmac-Sha256': sig }, body: hookBody,
    });
    expect(hookRes.status, await hookRes.clone().text()).toBe(201);
    const afterHookCusts = ((await (await req(app, 'GET', '/api/masters')).json()) as { customers: Array<{ accountNumber: string }> }).customers;
    expect(afterHookCusts.some((c) => c.accountNumber.startsWith('SHP-'))).toBe(true);

    /* 5. Public Khata Portal vector PDF + portalEnabled=false lockdown + field stripping */
    const token = buyer?.liveKhataToken ?? '';
    const pubJson = (await (await app.request(`/api/public/khata/${token}`)).json()) as {
      party: { invoices: Array<{ lines: Array<{ lotSupplierWarrantyUntil: string | null }> }> };
    };
    expect(pubJson.party.invoices[0]?.lines.every((l) => l.lotSupplierWarrantyUntil === null)).toBe(true);
    const pubPdf = await app.request(`/api/public/khata/${token}/statement.pdf`);
    expect(pubPdf.status).toBe(200);
    expect(Buffer.from(await pubPdf.arrayBuffer()).subarray(0, 5).toString('ascii')).toBe('%PDF-');

    await req(app, 'PATCH', `/api/masters/customers/${buyer?.id}`, { portalEnabled: false });
    expect((await app.request(`/api/public/khata/${token}`)).status).toBe(404);
    expect((await app.request(`/api/public/khata/${token}/statement.pdf`)).status).toBe(404);

    /* 6. Viewer RBAC lockdown & token/audit redaction */
    role = 'viewer';
    expect((await req(app, 'POST', '/api/claims', {})).status).toBe(403);
    expect((await req(app, 'POST', '/api/claims/settle-rma', {})).status).toBe(403);
    expect((await req(app, 'POST', '/api/sales/tranches', {})).status).toBe(403);
    expect((await req(app, 'GET', '/api/governance/overview')).status).toBe(403);
    const viewerMasters = (await (await req(app, 'GET', '/api/masters')).json()) as { customers: Array<{ liveKhataToken: string | null }> };
    expect(viewerMasters.customers.every((c) => c.liveKhataToken === null)).toBe(true);
    const viewerStmts = (await (await req(app, 'GET', '/api/accounting/statements')).json()) as { auditEvents: unknown[] };
    expect(viewerStmts.auditEvents).toEqual([]);

    /* 7. hideCostAndMargin redaction on masters, shelf-warranty & serial_trace */
    role = 'owner';
    await adminDb.update(orgMemberPolicies).set({ hideCostAndMargin: true }).where(eq(orgMemberPolicies.userId, ownerId));
    expect((await req(app, 'POST', '/api/reports/run', { engineId: 'serial_trace' })).status).toBe(403);
    const maskedMasters = (await (await req(app, 'GET', '/api/masters')).json()) as { products: Array<{ purchaseCost: number }> };
    expect(maskedMasters.products.every((p) => p.purchaseCost === 0)).toBe(true);
    await adminDb.update(orgMemberPolicies).set({ hideCostAndMargin: false }).where(eq(orgMemberPolicies.userId, ownerId));

    /* 8. CSRF cross-origin & missing-Origin cookie rejection & prod /docs disabled */
    const csrfRes = await req(app, 'POST', '/api/masters/business-units', { code: 'EVL', name: 'Evil' }, { Origin: 'https://evil.example' });
    expect(csrfRes.status).toBe(403);
    const cookieNoOrigin = await req(app, 'POST', '/api/masters/business-units', { code: 'EVL2', name: 'Evil2' }, { Cookie: 'better-auth.session_token=fake' });
    expect(cookieNoOrigin.status).toBe(403);
    const prodApp = createApp({ db: appDb, adminDb, nodeEnv: 'production' });
    expect((await prodApp.request('/docs')).status).toBe(404);

    /* 9. PostgreSQL role isolation, password_hash column block, users & organizations FORCE RLS */
    const authErr = await withTenantTx(appDb, org.id, (tx) => tx.execute(sql`SELECT id FROM auth_sessions LIMIT 1`)).catch((e: unknown) => e);
    expect((authErr as { cause?: { code?: string } })?.cause?.code).toBe('42501');
    const pwErr = await withTenantTx(appDb, org.id, (tx) => tx.execute(sql`SELECT password_hash FROM users LIMIT 1`)).catch((e: unknown) => e);
    expect((pwErr as { cause?: { code?: string } })?.cause?.code).toBe('42501');
    const planErr = await withTenantTx(appDb, org.id, (tx) => tx.execute(sql`DELETE FROM plans WHERE code = 'starter'`)).catch((e: unknown) => e);
    expect((planErr as { cause?: { code?: string } })?.cause?.code).toBe('42501');
    const visibleOrgs = await withTenantTx(appDb, org.id, (tx) => tx.select({ id: organizations.id }).from(organizations));
    expect(visibleOrgs.map((o) => o.id)).toEqual([org.id]);
    expect(visibleOrgs.some((o) => o.id === orgB.id)).toBe(false);
    expect(await withTenantTx(appDb, org.id, (tx) => tx.select({ id: customers.id }).from(customers).where(eq(customers.organizationId, orgB.id)))).toEqual([]);
  });
});
