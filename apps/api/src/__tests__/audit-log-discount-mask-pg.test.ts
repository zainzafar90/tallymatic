import { and, eq, inArray } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, auditLogs, createDb, invoiceUnitSlices, journalEntries, journalLines, orgMemberPolicies, roles, salesInvoiceLines, salesInvoices, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate, type ActorRole } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { resolveCreditNoteUnitBalanceTx } from '../modules/tranches/credit-note-units.helper.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

function send(app: ReturnType<typeof createApp>, method: 'POST' | 'PUT' | 'PATCH', path: string, body?: unknown, idem?: string) {
  const headers: Record<string, string> = {};

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (idem) {
    headers['Idempotency-Key'] = idem;
  }

  return app.request(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Governance Audit Mask, Legacy SC Provenance, Fixed Discount & Quarantine SC Mask', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('closes raw audit leak, legacy multi-SC BU corruption, price-list discount bypass, and quarantine SC cost exposure', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `R5 Audit ${sfx}`, slug: `r5-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `r5-${sfx}@tezaccount.pk`);
    let sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'owner' as ActorRole,
      canOverrideWarranty: true, isOrgAdmin: true, hideCostAndMargin: false,
      permissions: undefined as Record<string, string[]> | undefined,
    };
    const app = createApp({ db: appDb, adminDb, resolveSession: async () => sess });

    const mkUnit = async (code: string, rank: number) =>
      ((await (await send(app, 'POST', '/api/masters/business-units', { code, name: `Unit ${code}`, priorityRank: rank })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const [buA, buB, buC, buD] = await Promise.all([mkUnit('UA', 1), mkUnit('UB', 2), mkUnit('UC', 3), mkUnit('UD', 4)]);
    const cust = ((await (await send(app, 'POST', '/api/masters/customers', { businessName: 'LegacySC Cust', termDays: 0 })).json()) as { customer: { id: string } }).customer.id;
    const mkProd = async (tag: string, unitId: string, itemDiscountPct = 0) =>
      ((await (await send(app, 'POST', '/api/masters/products', { code: `${tag}-${sfx.slice(-4)}`, name: `Item ${tag}`, defaultBusinessUnitId: unitId, purchaseCostMajor: '400', salePriceMajor: '1000', itemDiscountPct })).json()) as { product: { id: string } }).product.id;
    const [pA, pB, pC, pD] = await Promise.all([mkProd('A', buA, 20), mkProd('B', buB), mkProd('C', buC), mkProd('D', buD)]);

    for (const [t, pid] of [['a', pA], ['b', pB], ['c', pC], ['d', pD]] as const) {
      expect((await send(app, 'POST', '/api/inventory/adjustments', { direction: 'in', date: today, productId: pid, qty: 10, unitCostMajor: '400' }, `in-${t}-${sfx}`)).status).toBe(201);
    }

    /* 1. Codex P1#2: Legacy credit note (post audit log without unappliedByUnit) deduces exact BU split & rejects ambiguous siblings */
    const siLeg = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: cust, invoiceDate: today, lines: [{ productId: pA, qty: 1, discountPct: 0, taxRatePct: 0 }, { productId: pB, qty: 1, taxRatePct: 0 }] }, `siL-${sfx}`)).json()) as { invoiceId: string; invoiceNumber: string });

    await withTenantTx(appDb, org.id, async (tx) => {
      await tx.update(invoiceUnitSlices).set({ creditedAmountMinor: 100_000n, remainingAmountMinor: 0n })
        .where(and(eq(invoiceUnitSlices.organizationId, org.id), eq(invoiceUnitSlices.documentId, siLeg.invoiceId), eq(invoiceUnitSlices.businessUnitId, buA)));
      const [legSc] = await tx.insert(salesInvoices).values({
        organizationId: org.id, docType: 'SC', invoiceNumber: `SC-LEG1-${sfx.slice(-4)}`, customerId: cust,
        invoiceDate: today, dueDate: today, subtotalMinor: 200_000n, taxMinor: 0n, totalMinor: 200_000n,
        paidMinor: 200_000n, creditedMinor: 100_000n, balanceDueMinor: 0n, status: 'paid', reference: siLeg.invoiceNumber,
      }).returning();

      if (!legSc) {
        throw new Error('Legacy SC insert failed');
      }

      await tx.insert(salesInvoiceLines).values([
        { organizationId: org.id, invoiceId: legSc.id, lineNo: 1, productId: pA, businessUnitId: buA, qtyUom: '1.0000', qtyBase: '1.0000', unitPriceMinor: 100_000n, discountBps: 0, discountMinor: 0n, taxBps: 0, taxMinor: 0n, lineTotalMinor: 100_000n },
        { organizationId: org.id, invoiceId: legSc.id, lineNo: 2, productId: pB, businessUnitId: buB, qtyUom: '1.0000', qtyBase: '1.0000', unitPriceMinor: 100_000n, discountBps: 0, discountMinor: 0n, taxBps: 0, taxMinor: 0n, lineTotalMinor: 100_000n },
      ]);
      await tx.insert(auditLogs).values({
        organizationId: org.id, actorId: ownerId, eventType: 'post', entityType: 'sales_credit', entityId: legSc.id,
        diffJson: { appliedToInvoice: '100000' },
      });

      const deduced = await resolveCreditNoteUnitBalanceTx(tx, org.id, legSc);

      expect(deduced.get(buA) ?? 0n).toBe(0n);
      expect(deduced.get(buB)).toBe(100_000n);

      /* Adding a second sibling SC against the same invoice makes legacy multi-BU split ambiguous -> rejects cleanly */
      await tx.insert(salesInvoices).values({
        organizationId: org.id, docType: 'SC', invoiceNumber: `SC-LEG2-${sfx.slice(-4)}`, customerId: cust,
        invoiceDate: today, dueDate: today, subtotalMinor: 100_000n, taxMinor: 0n, totalMinor: 100_000n,
        paidMinor: 100_000n, creditedMinor: 0n, balanceDueMinor: 0n, status: 'paid', reference: siLeg.invoiceNumber,
      });
      await expect(resolveCreditNoteUnitBalanceTx(tx, org.id, legSc)).rejects.toThrow(/per-division provenance/);
    });

    /* Live SC1 (A+B) + SC2 (quarantine A) offset onto C & D -> exact 0/0/0/0/NULL */
    const si1 = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: cust, invoiceDate: today, lines: [{ productId: pA, qty: 1, discountPct: 0, taxRatePct: 0 }, { productId: pB, qty: 1, taxRatePct: 0 }] }, `si1-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    expect((await send(app, 'POST', '/api/sales/tranches', { customerId: cust, invoiceId: si1, paymentDate: today, amountMajor: '1000', paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, allocationMode: 'manual', manualSplits: [{ businessUnitId: buB, amountMajor: '1000' }] }, `pb-${sfx}`)).status).toBe(201);
    const sc1 = ((await (await send(app, 'POST', '/api/sales/credits', { invoiceId: si1, creditDate: today, restockType: 'good_stock', lines: [{ productId: pA, qty: 1 }, { productId: pB, qty: 1 }] }, `sc1-${sfx}`)).json()) as { credit: { id: string } }).credit.id;
    const si2 = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: cust, invoiceDate: today, lines: [{ productId: pA, qty: 1, discountPct: 0, taxRatePct: 0 }] }, `si2-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    expect((await send(app, 'POST', '/api/sales/tranches', { customerId: cust, invoiceId: si2, paymentDate: today, amountMajor: '1000', paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, allocationMode: 'pro_rata' }, `pa-${sfx}`)).status).toBe(201);
    const sc2 = ((await (await send(app, 'POST', '/api/sales/credits', { invoiceId: si2, creditDate: today, restockType: 'quarantine_claim', lines: [{ productId: pA, qty: 1 }] }, `sc2-${sfx}`)).json()) as { credit: { id: string } }).credit.id;

    const siC = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: cust, invoiceDate: today, lines: [{ productId: pC, qty: 1, taxRatePct: 0 }] }, `siC-${sfx}`)).json()) as { invoiceId: string }).invoiceId;
    const siD = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: cust, invoiceDate: today, lines: [{ productId: pD, qty: 1, taxRatePct: 0 }] }, `siD-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    expect((await send(app, 'POST', `/api/sales/credits/${sc1}/offset`, { offsetDate: today, targetInvoiceId: siC, amountMajor: '1000' }, `off1-${sfx}`)).status).toBe(201);
    expect((await send(app, 'POST', `/api/sales/credits/${sc2}/offset`, { offsetDate: today, targetInvoiceId: siD, amountMajor: '1000' }, `off2-${sfx}`)).status).toBe(201);

    const arByUnit = await withTenantTx(appDb, org.id, async (tx) => {
      const [ar] = await tx.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.organizationId, org.id), eq(accounts.code, NOMINAL_CODES.DEBTORS)));
      const rows = await tx.select({ unit: journalLines.businessUnitId, d: journalLines.debitBaseMinor, c: journalLines.creditBaseMinor })
        .from(journalLines).innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
        .where(and(eq(journalLines.accountId, ar?.id ?? ''), eq(journalLines.partyId, cust), inArray(journalEntries.status, ['posted', 'reversed'])));
      const map = new Map<string, bigint>();

      for (const r of rows) {
        const k = r.unit ?? 'NULL';

        map.set(k, (map.get(k) ?? 0n) + r.d - r.c);
      }

      return map;
    });

    expect(arByUnit.get(buC) ?? 0n).toBe(0n);
    expect(arByUnit.get(buD) ?? 0n).toBe(0n);
    expect(arByUnit.get('NULL') ?? 0n).toBe(0n);

    /* 2. Codex P1#1 + Opus P1: Governance audit-logs & overview enforce roles_rbac/audit_log:view and hideCostAndMargin */
    sess = { organizationId: org.id, actorId: ownerId, actorRole: 'manager', canOverrideWarranty: false, isOrgAdmin: false, hideCostAndMargin: true, permissions: {} };
    expect((await app.request('/api/governance/audit-logs?entityType=stock_adjustment')).status).toBe(403);
    expect((await app.request('/api/governance/overview')).status).toBe(403);
    sess = { ...sess, permissions: { roles_rbac: ['view'] } };
    const govMasked = (await (await app.request('/api/governance/overview')).json()) as { auditLogs: unknown[] };

    expect(govMasked.auditLogs.length).toBe(0);

    sess = { ...sess, actorRole: 'clerk', hideCostAndMargin: false, permissions: { audit_log: ['view'], cost_visibility: ['view'] } };
    expect((await app.request('/api/governance/audit-logs?entityType=stock_adjustment')).status).toBe(200);

    /* 3. Codex P1#4: Quarantine SC detail hides QUARANTINE_STOCK (230102) for cashiers AND managers without cost_visibility */
    sess = { ...sess, actorRole: 'manager', hideCostAndMargin: false, permissions: { sales_credits: ['view'] } };
    const scDetail = (await (await app.request(`/api/sales/invoices/${sc2}/detail`)).json()) as {
      hideCostAndMargin: boolean;
      journalLines: Array<{ code: string }>;
      fifoConsumptions: unknown[];
    };

    expect(scDetail.hideCostAndMargin).toBe(true);
    expect(scDetail.fifoConsumptions.length).toBe(0);
    expect(scDetail.journalLines.some((l) => l.code === NOMINAL_CODES.QUARANTINE_STOCK || l.code === NOMINAL_CODES.COGS || l.code === NOMINAL_CODES.STOCK)).toBe(false);
    expect((await app.request(`/api/sales/invoices/${sc2}/pdf?template=journal_fifo`)).status).toBe(403);

    /* 4. Codex P1#3: Fixed-discount staff cannot apply 20% product discount over an overrideDiscounts=true price list */
    sess = { organizationId: org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true, hideCostAndMargin: false, permissions: undefined };
    const plId = ((await (await send(app, 'POST', '/api/inventory/price-lists', { name: `Tier-${sfx.slice(-4)}` })).json()) as { priceList: { id: string } }).priceList.id;

    expect((await send(app, 'PUT', `/api/inventory/price-lists/${plId}/customers`, { customerIds: [cust] })).status).toBe(200);
    expect((await send(app, 'PUT', `/api/inventory/price-lists/${plId}/rates`, { items: [{ productId: pA, customPriceMajor: '800', overrideDiscounts: true }] })).status).toBe(200);

    const [cashierRole] = await adminDb.select({ id: roles.id }).from(roles).where(and(eq(roles.organizationId, org.id), eq(roles.name, 'Counter Cashier'))).limit(1);
    const staffId = await ensureOrgOwnerUser(adminDb, org.id, `staff5-${sfx}@tezaccount.pk`);

    await adminDb.update(orgMemberPolicies).set({ isOrgAdmin: false, roleId: cashierRole?.id, fixedSaleRate: true, fixedDiscount: true })
      .where(and(eq(orgMemberPolicies.organizationId, org.id), eq(orgMemberPolicies.userId, staffId)));
    sess = { organizationId: org.id, actorId: staffId, actorRole: 'clerk', canOverrideWarranty: false, isOrgAdmin: false, hideCostAndMargin: true, permissions: { sales_invoices: ['view', 'add'] } };

    expect((await send(app, 'POST', '/api/sales/invoices', { customerId: cust, invoiceDate: today, lines: [{ productId: pA, qty: 1, discountPct: 20, taxRatePct: 0 }] }, `bad-disc-${sfx}`)).status).toBe(403);
    expect((await send(app, 'POST', '/api/sales/invoices', { customerId: cust, invoiceDate: today, lines: [{ productId: pA, qty: 1, taxRatePct: 0 }] }, `ok-tier-${sfx}`)).status).toBe(201);
  });
});
