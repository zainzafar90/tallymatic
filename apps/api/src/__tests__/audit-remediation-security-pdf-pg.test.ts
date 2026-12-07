import { verifyPassword } from 'better-auth/crypto';
import { and, eq } from 'drizzle-orm';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { authAccounts, createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { mapRoleCapabilities, todayIsoDate } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { decodeCode128BModules, encodeCode128B } from '../modules/pdf/code128.helper.js';
import { renderReportPdfBuffer } from '../modules/reports/report-pdf.renderer.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function send(app: ReturnType<typeof createApp>, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, idem?: string) {
  const headers: Record<string, string> = {};

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (idem) {
    headers['Idempotency-Key'] = idem;
  }

  return app.request(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
}

describe('Audit Remediation — Code 128B Barcodes & Full Multi-Page Report PDF', () => {
  it('encodes and decodes valid ISO/IEC 15417 Code 128B barcodes with checksum verification', () => {
    for (const sample of ['8901234567890', 'PNL-IP13-OLED', 'LOT/2026#99', 'SKU 42']) {
      const encoded = encodeCode128B(sample);

      expect(decodeCode128BModules(encoded.modules)).toBe(sample);
      const tampered = [...encoded.modules];

      tampered[6] = tampered[6] === 1 ? 2 : 1;
      expect(decodeCode128BModules(tampered)).toBeNull();
    }
  });

  it('paginates all 550 report rows into PDF without silent 500-row truncation', async () => {
    const rows = Array.from({ length: 550 }, (_, idx) => ({ num: `INV-${idx + 1}`, amt: (idx + 1) * 10 }));
    const buf = await renderReportPdfBuffer({
      engineId: 'sales_register',
      presetName: 'Full Register',
      title: 'Sales Register',
      basis: 'accrual',
      columns: [{ key: 'num', label: 'Invoice', type: 'string' }, { key: 'amt', label: 'Amount', type: 'number' }],
      rows,
      totals: { count: 550 },
      generatedAt: new Date().toISOString(),
      emptyReason: 'ok',
    });

    const raw = buf.toString('latin1');
    const pageCountMatch = /\/Count\s+(\d+)/.exec(raw);
    const streamRegex = /stream\n([\s\S]*?)\nendstream/g;
    let decodedText = '';

    for (const m of raw.matchAll(streamRegex)) {
      decodedText += inflateSync(Buffer.from(m[1] ?? '', 'latin1')).toString('latin1');
    }

    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(Number(pageCountMatch?.[1] ?? 0)).toBeGreaterThanOrEqual(10);
    expect(raw).toContain('/Type /Page');
    expect(decodedText).toContain('INV-1');
    expect(decodedText).toContain('INV-550');
  });
});

describe.skipIf(!process.env.RUN_PG_TESTS)('Audit Remediation — RBAC Enforcement, Order Guardrails, Cost Privacy & Staff Login', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('enforces saved role permissions, blocks SO price bypass, masks GL/adjustment costs, and creates working member credentials', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Audit Sec ${sfx}`, slug: `as-${sfx}` });
    const { org: org2 } = await bootstrapTenantOrg(adminDb, { name: `Audit Sec2 ${sfx}`, slug: `as2-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `as-${sfx}@tallymatic.pk`);
    let sess = {
      organizationId: org.id,
      actorId: ownerId,
      actorRole: 'owner' as 'owner' | 'manager' | 'clerk' | 'viewer',
      canOverrideWarranty: true,
      isOrgAdmin: true,
      hideCostAndMargin: false,
      permissions: undefined as Record<string, string[]> | undefined,
    };
    const app = createApp({ db: appDb, adminDb, resolveSession: async () => sess });

    /* 1. Built-in roles are seeded with non-empty permissions */
    const gov = (await (await app.request('/api/governance/overview')).json()) as {
      roles: Array<{ id: string; name: string; permissions: Array<{ resourceKey: string; actions: string[] }> }>;
    };
    const accountant = gov.roles.find((r) => r.name === 'Accountant');

    expect((accountant?.permissions.length ?? 0) > 10).toBe(true);

    /* 2. Seed unit, customer, product, and opening stock */
    expect((await send(app, 'POST', '/api/masters/business-units', { code: 'GEN', name: 'General', priorityRank: 1 })).status).toBe(201);
    const custId = ((await (await send(app, 'POST', '/api/masters/customers', { businessName: 'Sec Buyer', termDays: 0 })).json()) as { customer: { id: string } }).customer.id;
    const prodId = ((await (await send(app, 'POST', '/api/masters/products', { code: `SC-${sfx.slice(-4)}`, name: 'Charger', purchaseCostMajor: '400', salePriceMajor: '1000' })).json()) as { product: { id: string } }).product.id;

    expect((await send(app, 'POST', '/api/inventory/adjustments', { direction: 'in', date: today, productId: prodId, qty: 10, unitCostMajor: '400' }, `adj-${sfx}`)).status).toBe(201);

    /* 3. Create custom role 'Billing Specialist' with sales_invoices:add and verify real RBAC enforcement */
    expect((await send(app, 'POST', '/api/governance/roles', { name: 'Billing Specialist' })).status).toBe(201);
    const gov2 = (await (await app.request('/api/governance/overview')).json()) as { roles: Array<{ id: string; name: string }> };
    const billingRoleId = gov2.roles.find((r) => r.name === 'Billing Specialist')?.id ?? '';

    expect((await send(app, 'PUT', `/api/governance/roles/${billingRoleId}/permissions`, {
      permissions: [{ permissionGroup: 'sales', resourceKey: 'sales_invoices', actions: ['view', 'add'] }],
    })).status).toBe(200);

    /* Add team member with initialPassword -> verify BetterAuth credential hash and cross-org hijack block */
    const staffEmail = `staff-${sfx}@tallymatic.pk`;
    const addMem = await send(app, 'POST', '/api/governance/members', {
      name: 'Zara Biller', email: staffEmail, initialPassword: 'StaffPass!123', roleId: billingRoleId,
      fixedSaleRate: true, fixedDiscount: true, restrictAboveCreditLimit: true, hideCostAndMargin: true,
    });

    expect(addMem.status, await addMem.clone().text()).toBe(201);
    const staffUserId = ((await addMem.json()) as { member: { userId: string } }).member.userId;
    const [cred] = await adminDb.select().from(authAccounts).where(and(eq(authAccounts.userId, staffUserId), eq(authAccounts.providerId, 'credential')));

    expect(cred?.password).toBeTruthy();
    expect(await verifyPassword({ hash: cred?.password ?? '', password: 'StaffPass!123' })).toBe(true);

    /* Same email cannot be hijacked into org2 */
    const org2OwnerId = await ensureOrgOwnerUser(adminDb, org2.id, `as2-${sfx}@tallymatic.pk`);
    const app2 = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: org2.id, actorId: org2OwnerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });
    const org2Roles = ((await (await app2.request('/api/governance/overview')).json()) as { roles: Array<{ id: string }> }).roles;

    expect((await send(app2, 'POST', '/api/governance/members', { name: 'Hijack', email: staffEmail, roleId: org2Roles[0]?.id ?? '' })).status).toBe(409);

    /* 4. Custom role 'Billing Specialist' derives clerk capability from saved permissions and can post catalog SI */
    const billPerms = { sales_invoices: ['view', 'add'], sales_orders: ['view', 'add'] };
    const derived = mapRoleCapabilities('Billing Specialist', billPerms);

    expect(derived.actorRole).toBe('clerk');
    sess = {
      organizationId: org.id, actorId: staffUserId, actorRole: derived.actorRole,
      canOverrideWarranty: false, isOrgAdmin: false, hideCostAndMargin: true, permissions: billPerms,
    };
    const postedSi = await send(app, 'POST', '/api/sales/invoices', {
      customerId: custId, invoiceDate: today, lines: [{ productId: prodId, qty: 1, taxRatePct: 0 }],
    }, `bs-si-${sfx}`);

    expect(postedSi.status, await postedSi.clone().text()).toBe(201);

    /* Removing sales_invoices:add blocks POST /api/sales/invoices even for a manager/Accountant */
    sess = { ...sess, actorRole: 'manager', permissions: { sales_invoices: ['view'] } };
    expect((await send(app, 'POST', '/api/sales/invoices', {
      customerId: custId, invoiceDate: today, lines: [{ productId: prodId, qty: 1, taxRatePct: 0 }],
    })).status).toBe(403);

    /* 5. Restricted clerk cannot bypass price/discount locks via SO or SQ pipeline */
    sess = { ...sess, actorRole: 'clerk', permissions: billPerms };
    expect((await send(app, 'POST', '/api/sales/orders', {
      customerId: custId, docDate: today, lines: [{ productId: prodId, qty: 1, unitPriceMajor: '500' }],
    })).status).toBe(403);
    expect((await send(app, 'POST', '/api/sales/pipeline', {
      docType: 'SO', customerId: custId, docDate: today, lines: [{ productId: prodId, qty: 1, itemDiscountPct: 10, taxPct: 0 }],
    })).status).toBe(403);

    /* 6. hideCostAndMargin masks COGS/Stock lines on Journal Detail and values on Stock Adjustments */
    const journals = (await (await app.request('/api/accounting/journals')).json()) as { journals: Array<{ id: string; voucherType: string }> };
    const siJournalId = journals.journals.find((j) => j.voucherType === 'SI')?.id ?? '';
    const detail = (await (await app.request(`/api/accounting/journals/${siJournalId}`)).json()) as { hideCostAndMargin: boolean; lines: Array<{ accountCode: string }> };

    expect(detail.hideCostAndMargin).toBe(true);
    expect(detail.lines.some((l) => l.accountCode === NOMINAL_CODES.COGS || l.accountCode === NOMINAL_CODES.STOCK)).toBe(false);

    const adjMasked = (await (await app.request('/api/inventory/adjustments')).json()) as { adjustments: Array<{ value: number | null }> };

    expect(adjMasked.adjustments.every((a) => a.value === null)).toBe(true);
  });
});
