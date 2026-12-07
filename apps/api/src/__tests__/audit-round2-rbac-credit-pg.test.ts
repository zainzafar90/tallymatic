import { and, eq, inArray } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, createDb, journalEntries, journalLines, withTenantTx } from '@tallymatic/db';
import { getDefaultRolePermissions } from '@tallymatic/shared';
import { createApp } from '../app.js';
import { mapRoleCapabilities, todayIsoDate, type ActorRole } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function send(app: ReturnType<typeof createApp>, method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown, idem?: string) {
  const headers: Record<string, string> = {};

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (idem) {
    headers['Idempotency-Key'] = idem;
  }

  return app.request(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Audit Round 2 — Strict RBAC, Per-Unit Credit Provenance, Authoritative Zero & GL Register Mask', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('enforces strict route permissions without manager escalation, masks register COGS, and keeps per-unit debtors exact', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `R2 Audit ${sfx}`, slug: `r2-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `r2-${sfx}@tallymatic.pk`);
    let sess = {
      organizationId: org.id,
      actorId: ownerId,
      actorRole: 'owner' as ActorRole,
      canOverrideWarranty: true,
      isOrgAdmin: true,
      hideCostAndMargin: false,
      permissions: undefined as Record<string, string[]> | undefined,
    };
    const app = createApp({ db: appDb, adminDb, resolveSession: async () => sess });

    /* Seed 3 business units (A, B, C), customer, and 3 products (cost 400, price 1000) */
    const buA = ((await (await send(app, 'POST', '/api/masters/business-units', { code: 'UA', name: 'Unit A', priorityRank: 1 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const buB = ((await (await send(app, 'POST', '/api/masters/business-units', { code: 'UB', name: 'Unit B', priorityRank: 2 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const buC = ((await (await send(app, 'POST', '/api/masters/business-units', { code: 'UC', name: 'Unit C', priorityRank: 3 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const cust1 = ((await (await send(app, 'POST', '/api/masters/customers', { businessName: 'CrossBU Buyer', termDays: 0 })).json()) as { customer: { id: string } }).customer.id;
    const cust2 = ((await (await send(app, 'POST', '/api/masters/customers', { businessName: 'SecondSC Buyer', termDays: 0 })).json()) as { customer: { id: string } }).customer.id;
    const pA = ((await (await send(app, 'POST', '/api/masters/products', { code: `A-${sfx.slice(-4)}`, name: 'Item A', defaultBusinessUnitId: buA, purchaseCostMajor: '400', salePriceMajor: '1000' })).json()) as { product: { id: string } }).product.id;
    const pB = ((await (await send(app, 'POST', '/api/masters/products', { code: `B-${sfx.slice(-4)}`, name: 'Item B', defaultBusinessUnitId: buB, purchaseCostMajor: '400', salePriceMajor: '1000' })).json()) as { product: { id: string } }).product.id;
    const pC = ((await (await send(app, 'POST', '/api/masters/products', { code: `C-${sfx.slice(-4)}`, name: 'Item C', defaultBusinessUnitId: buC, purchaseCostMajor: '400', salePriceMajor: '1000' })).json()) as { product: { id: string } }).product.id;

    for (const [tag, pid] of [['a', pA], ['b', pB], ['c', pC]] as const) {
      expect((await send(app, 'POST', '/api/inventory/adjustments', { direction: 'in', date: today, productId: pid, qty: 10, unitCostMajor: '400' }, `adj-${tag}-${sfx}`)).status).toBe(201);
    }

    /* 1. Codex P1#2: Inv A1000+B1000 -> pay A1000 -> return both -> offset A1000 onto C1000 -> GL per unit must be 0/0/0 */
    const si1 = ((await (await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust1, invoiceDate: today,
      lines: [{ productId: pA, qty: 1, taxRatePct: 0 }, { productId: pB, qty: 1, taxRatePct: 0 }],
    }, `si1-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    expect((await send(app, 'POST', '/api/sales/tranches', {
      customerId: cust1, invoiceId: si1, paymentDate: today, amountMajor: '1000',
      paymentMode: 'cash', bankAccountCode: '230901', allocationMode: 'manual',
      manualSplits: [{ businessUnitId: buA, amountMajor: '1000' }],
    }, `payA-${sfx}`)).status).toBe(201);

    const scBoth = ((await (await send(app, 'POST', '/api/sales/credits', {
      invoiceId: si1, creditDate: today, restockType: 'good_stock',
      lines: [{ productId: pA, qty: 1 }, { productId: pB, qty: 1 }],
    }, `scboth-${sfx}`)).json()) as { credit: { id: string } }).credit.id;
    const siC = ((await (await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust1, invoiceDate: today, lines: [{ productId: pC, qty: 1, taxRatePct: 0 }],
    }, `siC-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    expect((await send(app, 'POST', `/api/sales/credits/${scBoth}/offset`, { offsetDate: today, targetInvoiceId: siC, amountMajor: '1000' }, `offC-${sfx}`)).status).toBe(201);

    const perUnitNet = await withTenantTx(appDb, org.id, async (tx) => {
      const [ar] = await tx.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.organizationId, org.id), eq(accounts.code, NOMINAL_CODES.DEBTORS)));
      const rows = await tx.select({ unit: journalLines.businessUnitId, d: journalLines.debitBaseMinor, c: journalLines.creditBaseMinor })
        .from(journalLines)
        .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
        .where(and(eq(journalLines.accountId, ar?.id ?? ''), eq(journalLines.partyId, cust1), inArray(journalEntries.status, ['posted', 'reversed'])));
      const map = new Map<string, bigint>();

      for (const r of rows) {
        if (r.unit) {
          map.set(r.unit, (map.get(r.unit) ?? 0n) + r.d - r.c);
        }
      }

      return map;
    });

    expect(perUnitNet.get(buA) ?? 0n).toBe(0n);
    expect(perUnitNet.get(buB) ?? 0n).toBe(0n);
    expect(perUnitNet.get(buC) ?? 0n).toBe(0n);

    /* 2. Codex P1#4: Inv 2000 -> SC1 1000 -> pay 1000 -> SC2 1000 (appliedToInvoice="0") -> SC2 can offset Inv2 */
    const si2k = ((await (await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust2, invoiceDate: today, lines: [{ productId: pA, qty: 2, taxRatePct: 0 }],
    }, `si2k-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    expect((await send(app, 'POST', '/api/sales/credits', { invoiceId: si2k, creditDate: today, restockType: 'good_stock', lines: [{ productId: pA, qty: 1 }] }, `sc2a-${sfx}`)).status).toBe(201);
    expect((await send(app, 'POST', '/api/sales/tranches', { customerId: cust2, invoiceId: si2k, paymentDate: today, amountMajor: '1000', paymentMode: 'cash', bankAccountCode: '230901', allocationMode: 'pro_rata' }, `p2k-${sfx}`)).status).toBe(201);
    const scSecond = ((await (await send(app, 'POST', '/api/sales/credits', { invoiceId: si2k, creditDate: today, restockType: 'good_stock', lines: [{ productId: pA, qty: 1 }] }, `sc2b-${sfx}`)).json()) as { credit: { id: string } }).credit.id;
    const si2Next = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: cust2, invoiceDate: today, lines: [{ productId: pC, qty: 1, taxRatePct: 0 }] }, `si2n-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    expect((await send(app, 'POST', `/api/sales/credits/${scSecond}/offset`, { offsetDate: today, targetInvoiceId: si2Next, amountMajor: '1000' }, `off2b-${sfx}`)).status).toBe(201);

    /* 3. Codex P1#3: Journal register masks COGS debits for restricted clerk (1000 instead of 1400) */
    const ownerReg = (await (await app.request('/api/accounting/journals')).json()) as { journals: Array<{ voucherType: string; totalDebit: number }> };
    const ownerSi = ownerReg.journals.find((j) => j.voucherType === 'SI' && j.totalDebit === 1400);

    expect(ownerSi).toBeDefined();

    /* 4. Opus P1#1 & #2 + Codex P1#1: No manager elevation & strict route permissions */
    const prodOnlyPerms = { products: ['view', 'add'] };

    expect(mapRoleCapabilities('Catalog Helper', prodOnlyPerms).actorRole).toBe('clerk');
    sess = { organizationId: org.id, actorId: ownerId, actorRole: 'clerk', canOverrideWarranty: false, isOrgAdmin: false, hideCostAndMargin: true, permissions: prodOnlyPerms };

    const clerkReg = (await (await app.request('/api/accounting/journals')).json()) as { journals: Array<{ voucherType: string; totalDebit: number }> };

    expect(clerkReg.journals.some((j) => j.voucherType === 'SI' && j.totalDebit === 1400)).toBe(false);
    expect(clerkReg.journals.some((j) => j.voucherType === 'SI' && j.totalDebit === 1000)).toBe(true);

    expect((await send(app, 'POST', '/api/masters/products', { code: `NP-${sfx.slice(-4)}`, name: 'New Prod', purchaseCostMajor: '100', salePriceMajor: '200' })).status).toBe(201);
    expect((await send(app, 'POST', '/api/banking/transfers', { transferDate: today, fromAccountCode: '230901', toAccountCode: '230902', amountMajor: '100', memo: 'No' })).status).toBe(403);
    expect((await send(app, 'POST', '/api/banking/vouchers', { docType: 'EP', voucherDate: today, amountMajor: '100', bankAccountCode: '230901', offsetAccountCode: '710201', memo: 'No' })).status).toBe(403);
    expect((await send(app, 'POST', `/api/sales/invoices/${si2Next}/void`, { voidDate: today, reason: 'No' })).status).toBe(403);
    expect((await send(app, 'POST', '/api/inventory/adjustments', { direction: 'in', date: today, productId: pA, qty: 1, unitCostMajor: '400' })).status).toBe(403);

    /* Counter Cashier ticking pos_counter:void stays clerk and stays blocked from SI void & transfers */
    const cashierPerms: Record<string, string[]> = { pos_counter: ['view', 'add', 'void'], task_center: ['view', 'add', 'delete'] };

    expect(mapRoleCapabilities('Counter Cashier', cashierPerms).actorRole).toBe('clerk');
    sess = { ...sess, actorRole: 'clerk', permissions: cashierPerms };
    expect((await send(app, 'POST', `/api/sales/invoices/${si2Next}/void`, { voidDate: today, reason: 'No' })).status).toBe(403);
    expect((await send(app, 'POST', '/api/banking/transfers', { transferDate: today, fromAccountCode: '230901', toAccountCode: '230902', amountMajor: '100', memo: 'No' })).status).toBe(403);

    /* Built-in Accountant stays blocked from SI void and stock adjustments */
    const acctPerms = Object.fromEntries(getDefaultRolePermissions('Accountant').map((p) => [p.resourceKey, p.actions]));

    sess = { ...sess, actorRole: 'manager', hideCostAndMargin: false, permissions: acctPerms };
    expect((await send(app, 'POST', `/api/sales/invoices/${si2Next}/void`, { voidDate: today, reason: 'No' })).status).toBe(403);
    expect((await send(app, 'POST', '/api/inventory/adjustments', { direction: 'in', date: today, productId: pA, qty: 1, unitCostMajor: '400' })).status).toBe(403);
  });
});
