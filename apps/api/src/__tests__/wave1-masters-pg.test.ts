import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, createDb, withTenantTx } from '@tallymatic/db';
import { createApp } from '../app.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';
const AUTH_URL = process.env.DATABASE_AUTH_URL ?? 'postgresql://tallymatic_auth:tallymatic_auth_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 1 Slice 1.1 — Session Onboarding & Masters CRUD', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  function buildAuthApp() {
    return createApp({
      db: appDb,
      adminDb,
      authConfig: {
        databaseUrl: AUTH_URL,
        secret: 'test-secret-for-wave1-masters-and-onboarding-32chars',
        baseUrl: 'http://127.0.0.1:4001',
      },
    });
  }

  it('signs up via Better Auth, onboards a new org, and exercises full Masters CRUD with RLS isolation', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const app = buildAuthApp();

    const unauthed = await app.request('/api/session');
    expect(unauthed.status).toBe(401);

    const signUpRes = await app.request('/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `w1-${suffix}@tallymatic.pk`,
        password: 'StrongPassword123!',
        name: 'Wave 1 Merchant',
      }),
    });
    expect(signUpRes.status).toBe(200);
    const cookie = signUpRes.headers.get('set-cookie')?.split(';')[0] ?? '';

    const preOrg = await app.request('/api/session', { headers: { Cookie: cookie } });
    expect(preOrg.status).toBe(200);
    const preOrgJson = (await preOrg.json()) as { authenticated: boolean; hasOrganization: boolean };
    expect(preOrgJson.authenticated).toBe(true);
    expect(preOrgJson.hasOrganization).toBe(false);

    const onboardRes = await app.request('/api/onboarding/organization', {
      method: 'POST',
      headers: { Cookie: cookie, Origin: 'http://127.0.0.1:4000', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `Lahore Solar ${suffix}`, businessUnitLabel: 'Division' }),
    });
    expect(onboardRes.status, await onboardRes.clone().text()).toBe(201);
    const onboardJson = (await onboardRes.json()) as { organization: { id: string; name: string } };
    const orgId = onboardJson.organization.id;

    const postOrg = await app.request('/api/session', { headers: { Cookie: cookie } });
    expect(postOrg.status).toBe(200);
    const postOrgJson = (await postOrg.json()) as {
      hasOrganization: boolean;
      actorRole: string;
      organization: { id: string };
    };
    expect(postOrgJson.hasOrganization).toBe(true);
    expect(postOrgJson.actorRole).toBe('owner');
    expect(postOrgJson.organization.id).toBe(orgId);

    /* Reject non-cash nominal as Business Unit defaultCashAccountId */
    const nonCashId = await withTenantTx(appDb, orgId, async (tx) => {
      const [salesAcct] = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(eq(accounts.code, NOMINAL_CODES.SALES_INCOME))
        .limit(1);

      return salesAcct?.id ?? '';
    });
    const badUnitRes = await app.request('/api/masters/business-units', {
      method: 'POST',
      headers: { Cookie: cookie, Origin: 'http://127.0.0.1:4000', 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'BAD', name: 'Bad Cashbox', defaultCashAccountId: nonCashId }),
    });
    expect(badUnitRes.status).toBe(400);

    const unitRes = await app.request('/api/masters/business-units', {
      method: 'POST',
      headers: {
        Cookie: cookie,
        Origin: 'http://127.0.0.1:4000',
        'Content-Type': 'application/json',
        'Idempotency-Key': `bu-${suffix}`,
      },
      body: JSON.stringify({ code: 'SOL', name: 'Solar Panels', colorHex: '#0EA5E9', priorityRank: 10 }),
    });
    expect(unitRes.status).toBe(201);
    const unitJson = (await unitRes.json()) as { businessUnit: { id: string; code: string } };
    expect(unitJson.businessUnit.code).toBe('SOL');

    /* Idempotent replay returns exact same Business Unit */
    const replayUnit = await app.request('/api/masters/business-units', {
      method: 'POST',
      headers: {
        Cookie: cookie,
        Origin: 'http://127.0.0.1:4000',
        'Content-Type': 'application/json',
        'Idempotency-Key': `bu-${suffix}`,
      },
      body: JSON.stringify({ code: 'SOL', name: 'Solar Panels', colorHex: '#0EA5E9', priorityRank: 10 }),
    });
    const replayJson = (await replayUnit.json()) as { businessUnit: { id: string }; replayed: boolean };
    expect(replayJson.replayed).toBe(true);
    expect(replayJson.businessUnit.id).toBe(unitJson.businessUnit.id);

    const supRes = await app.request('/api/masters/suppliers', {
      method: 'POST',
      headers: { Cookie: cookie, Origin: 'http://127.0.0.1:4000', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        businessName: 'Longi Pakistan Distributors',
        termDays: 30,
        defaultSupplierWarrantyDays: 90,
      }),
    });
    expect(supRes.status).toBe(201);
    const supJson = (await supRes.json()) as { supplier: { id: string; accountNumber: string } };
    expect(supJson.supplier.accountNumber).toBe('SUP-0001');

    const custRes = await app.request('/api/masters/customers', {
      method: 'POST',
      headers: { Cookie: cookie, Origin: 'http://127.0.0.1:4000', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        businessName: 'Bilal Electric Co',
        creditLimitMajor: '250000.50',
        linkedSupplierId: supJson.supplier.id,
      }),
    });
    expect(custRes.status).toBe(201);
    const custJson = (await custRes.json()) as {
      customer: { id: string; accountNumber: string; creditLimitMinor: string };
    };
    expect(custJson.customer.accountNumber).toBe('CUST-0001');
    expect(custJson.customer.creditLimitMinor).toBe('25000050');

    const prodRes = await app.request('/api/masters/products', {
      method: 'POST',
      headers: { Cookie: cookie, Origin: 'http://127.0.0.1:4000', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Longi 585W Hi-MO 6',
        defaultBusinessUnitId: unitJson.businessUnit.id,
        salePriceMajor: '18500.00',
        purchaseCostMajor: '15200.00',
        defaultSupplierWarrantyDays: 90,
        defaultCustomerWarrantyDays: 30,
        warrantyCapPolicy: 'capped_by_supplier',
      }),
    });
    expect(prodRes.status).toBe(201);
    const prodJson = (await prodRes.json()) as { product: { id: string; salePriceMinor: string } };
    expect(prodJson.product.salePriceMinor).toBe('1850000');

    const patchCust = await app.request(`/api/masters/customers/${custJson.customer.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie, Origin: 'http://127.0.0.1:4000', 'Content-Type': 'application/json' },
      body: JSON.stringify({ businessName: 'Bilal Solar & Electric', creditLimitMajor: '300000.00' }),
    });
    expect(patchCust.status).toBe(200);
    const patchedJson = (await patchCust.json()) as { customer: { businessName: string; creditLimitMinor: string } };
    expect(patchedJson.customer.businessName).toBe('Bilal Solar & Electric');
    expect(patchedJson.customer.creditLimitMinor).toBe('30000000');

    const overviewRes = await app.request('/api/masters', { headers: { Cookie: cookie } });
    expect(overviewRes.status).toBe(200);
    const overview = (await overviewRes.json()) as {
      customers: unknown[];
      suppliers: unknown[];
      products: unknown[];
      businessUnits: unknown[];
      bankAccounts: unknown[];
    };
    expect(overview.customers.length).toBe(1);
    expect(overview.suppliers.length).toBe(1);
    expect(overview.products.length).toBe(1);
    expect(overview.businessUnits.length).toBeGreaterThanOrEqual(2);
    expect(overview.bankAccounts.length).toBeGreaterThan(0);

    /* Separate tenant cannot read or update Org A's customer */
    const otherSignUp = await app.request('/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `w1-other-${suffix}@tallymatic.pk`,
        password: 'StrongPassword123!',
        name: 'Other Tenant',
      }),
    });
    const otherCookie = otherSignUp.headers.get('set-cookie')?.split(';')[0] ?? '';
    await app.request('/api/onboarding/organization', {
      method: 'POST',
      headers: { Cookie: otherCookie, Origin: 'http://127.0.0.1:4000', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `Other Org ${suffix}` }),
    });
    const crossPatch = await app.request(`/api/masters/customers/${custJson.customer.id}`, {
      method: 'PATCH',
      headers: { Cookie: otherCookie, Origin: 'http://127.0.0.1:4000', 'Content-Type': 'application/json' },
      body: JSON.stringify({ businessName: 'Hijacked' }),
    });
    expect(crossPatch.status).toBe(404);
  });
});
