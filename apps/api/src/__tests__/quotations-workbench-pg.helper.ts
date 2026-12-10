import { and, eq } from 'drizzle-orm';
import { expect } from 'vitest';
import {
  orgMemberPolicies,
  organizations,
  type TezAccountDb,
} from '@tezaccount/db';
import { createApp } from '../app.js';
import { bootstrapTenantOrg } from '../modules/tenant/bootstrap-tenant.js';

export function sendReq(
  app: ReturnType<typeof createApp>,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: unknown,
  headers?: Record<string, string>
) {
  return app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(headers ?? {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

export async function verifyQuotationPdfFormats(
  app: ReturnType<typeof createApp>,
  quoteId: string
) {
  for (const tpl of ['a4', 'mini80mm', 'urdu'] as const) {
    const res = await app.request(`/api/sales/quotes/${quoteId}/pdf?template=${tpl}`);

    expect(res.status, `PDF ${tpl}`).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/pdf');
    const bytes = new Uint8Array(await res.arrayBuffer());
    const header = Buffer.from(bytes.slice(0, 5)).toString('ascii');

    expect(header).toBe('%PDF-');
  }
}

export async function verifyOrgSwitcherFlow(
  adminDb: TezAccountDb,
  appDb: TezAccountDb,
  authUrl: string,
  suffix: string
) {
  const authApp = createApp({
    db: appDb,
    adminDb,
    authConfig: {
      databaseUrl: authUrl,
      secret: 'test-secret-for-quotations-workbench-switcher-32c',
      baseUrl: 'http://127.0.0.1:4001',
    },
  });
  const signUp = await sendReq(authApp, 'POST', '/api/auth/sign-up/email', {
    email: `orgsw-${suffix}@tezaccount.pk`,
    password: 'StrongPassword123!',
    name: 'Switcher Merchant',
  });

  expect(signUp.status).toBe(200);
  const cookie = signUp.headers.get('set-cookie')?.split(';')[0] ?? '';
  const authHdr = { Cookie: cookie, Origin: 'http://127.0.0.1:4000' };

  const ob1Res = await sendReq(authApp, 'POST', '/api/onboarding/organization', { name: `Org One ${suffix}`, businessUnitLabel: 'Div' }, authHdr);
  const ob2Res = await sendReq(authApp, 'POST', '/api/onboarding/organization', { name: `Org Two ${suffix}`, businessUnitLabel: 'Div' }, authHdr);

  expect(ob1Res.status).toBe(201);
  expect(ob2Res.status).toBe(201);
  const org1Id = ((await ob1Res.json()) as { organization: { id: string } }).organization.id;
  const org2Id = ((await ob2Res.json()) as { organization: { id: string } }).organization.id;
  const { org: outsiderOrg } = await bootstrapTenantOrg(adminDb, { name: `Outsider ${suffix}`, slug: `out-${suffix}` });

  const list1 = (await (await authApp.request('/api/session/organizations', { headers: { Cookie: cookie } })).json()) as {
    organizations: Array<{ id: string; isActive: boolean }>;
  };

  expect(list1.organizations.map((o) => o.id).sort()).toEqual([org1Id, org2Id].sort());
  expect(list1.organizations.find((o) => o.id === org2Id)?.isActive).toBe(true);

  const sw1 = await sendReq(authApp, 'POST', '/api/session/active-organization', { organizationId: org1Id }, authHdr);

  expect(sw1.status).toBe(200);
  expect((await sendReq(authApp, 'POST', '/api/session/active-organization', { organizationId: outsiderOrg.id }, authHdr)).status).toBe(403);

  const sessAfterSw = (await (await authApp.request('/api/session', { headers: { Cookie: cookie } })).json()) as {
    organization: { id: string } | null;
    canViewCost: boolean;
  };

  expect(sessAfterSw.organization?.id).toBe(org1Id);
  expect(sessAfterSw.canViewCost).toBe(true);

  await adminDb
    .update(orgMemberPolicies)
    .set({ hideCostAndMargin: true })
    .where(eq(orgMemberPolicies.organizationId, org1Id));

  const sessMasked = (await (await authApp.request('/api/session', { headers: { Cookie: cookie } })).json()) as {
    canViewCost: boolean;
  };

  expect(sessMasked.canViewCost).toBe(false);

  const [org1Row] = await adminDb.select().from(organizations).where(eq(organizations.id, org1Id));

  expect(org1Row?.id).toBe(org1Id);

  await adminDb
    .update(orgMemberPolicies)
    .set({ status: 'suspended' })
    .where(eq(orgMemberPolicies.organizationId, org1Id));

  const fallbackSess = (await (await authApp.request('/api/session', { headers: { Cookie: cookie } })).json()) as {
    organization: { id: string } | null;
  };

  expect(fallbackSess.organization?.id).toBe(org2Id);

  const listAfterRevoke = (await (await authApp.request('/api/session/organizations', { headers: { Cookie: cookie } })).json()) as {
    organizations: Array<{ id: string; isActive: boolean }>;
  };

  expect(listAfterRevoke.organizations.map((o) => o.id)).toEqual([org2Id]);
  expect(listAfterRevoke.organizations[0]?.isActive).toBe(true);

  await adminDb.delete(orgMemberPolicies).where(and(eq(orgMemberPolicies.organizationId, org1Id), eq(orgMemberPolicies.status, 'suspended')));
}
