import { and, eq, inArray } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, createDb, journalEntries, journalLines, orgMemberPolicies, roles, withTenantTx } from '@tallymatic/db';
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

describe.skipIf(!process.env.RUN_PG_TESTS)('RBAC Empty-Role, PDC, Cost Masking & Refund Reuse Regressions', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('closes empty-role bypass, PDC/account-class RBAC, multi-SC BU provenance, full cost mask, refund reuse & fixed-rate SO conversion', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `R3 Audit ${sfx}`, slug: `r3-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `r3-${sfx}@tallymatic.pk`);
    let sess = {
      organizationId: org.id, actorId: ownerId, actorRole: 'owner' as ActorRole,
      canOverrideWarranty: true, isOrgAdmin: true, hideCostAndMargin: false,
      permissions: undefined as Record<string, string[]> | undefined,
    };
    const app = createApp({ db: appDb, adminDb, resolveSession: async () => sess });

    /* Seed 4 divisions, 2 customers, 1 supplier, 4 products (cost 400, price 1000) */
    const mkUnit = async (code: string, rank: number) =>
      ((await (await send(app, 'POST', '/api/masters/business-units', { code, name: `Unit ${code}`, priorityRank: rank })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const [buA, buB, buC, buD] = await Promise.all([mkUnit('UA', 1), mkUnit('UB', 2), mkUnit('UC', 3), mkUnit('UD', 4)]);
    const custSc = ((await (await send(app, 'POST', '/api/masters/customers', { businessName: 'MultiSC Cust', termDays: 0 })).json()) as { customer: { id: string } }).customer.id;
    const custRef = ((await (await send(app, 'POST', '/api/masters/customers', { businessName: 'AdvRefund Cust', termDays: 0 })).json()) as { customer: { id: string } }).customer.id;
    const supId = ((await (await send(app, 'POST', '/api/masters/suppliers', { businessName: 'Pdc Sup', termDays: 0 })).json()) as { supplier: { id: string } }).supplier.id;
    const mkProd = async (tag: string, unitId: string) =>
      ((await (await send(app, 'POST', '/api/masters/products', { code: `${tag}-${sfx.slice(-4)}`, name: `Item ${tag}`, defaultBusinessUnitId: unitId, purchaseCostMajor: '400', salePriceMajor: '1000' })).json()) as { product: { id: string } }).product.id;
    const [pA, pB, pC, pD] = await Promise.all([mkProd('A', buA), mkProd('B', buB), mkProd('C', buC), mkProd('D', buD)]);

    for (const [t, pid] of [['a', pA], ['b', pB], ['c', pC], ['d', pD]] as const) {
      expect((await send(app, 'POST', '/api/inventory/adjustments', { direction: 'in', date: today, productId: pid, qty: 10, unitCostMajor: '400' }, `in-${t}-${sfx}`)).status).toBe(201);
    }

    /* 1. Codex P1#2: Multi-SC BU provenance — A unpaid + B paid -> SC1(A+B) -> SC2(A) -> offset SC1 to C, SC2 to D -> 0/0/0/0/null=0 */
    const si1 = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: custSc, invoiceDate: today, lines: [{ productId: pA, qty: 1, taxRatePct: 0 }, { productId: pB, qty: 1, taxRatePct: 0 }] }, `si1-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    expect((await send(app, 'POST', '/api/sales/tranches', { customerId: custSc, invoiceId: si1, paymentDate: today, amountMajor: '1000', paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, allocationMode: 'manual', manualSplits: [{ businessUnitId: buB, amountMajor: '1000' }] }, `pb-${sfx}`)).status).toBe(201);
    const sc1 = ((await (await send(app, 'POST', '/api/sales/credits', { invoiceId: si1, creditDate: today, restockType: 'good_stock', lines: [{ productId: pA, qty: 1 }, { productId: pB, qty: 1 }] }, `sc1-${sfx}`)).json()) as { credit: { id: string } }).credit.id;
    const si2 = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: custSc, invoiceDate: today, lines: [{ productId: pA, qty: 1, taxRatePct: 0 }] }, `si2-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    expect((await send(app, 'POST', '/api/sales/tranches', { customerId: custSc, invoiceId: si2, paymentDate: today, amountMajor: '1000', paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, allocationMode: 'pro_rata' }, `pa-${sfx}`)).status).toBe(201);
    const sc2 = ((await (await send(app, 'POST', '/api/sales/credits', { invoiceId: si2, creditDate: today, restockType: 'good_stock', lines: [{ productId: pA, qty: 1 }] }, `sc2-${sfx}`)).json()) as { credit: { id: string } }).credit.id;
    const siC = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: custSc, invoiceDate: today, lines: [{ productId: pC, qty: 1, taxRatePct: 0 }] }, `siC-${sfx}`)).json()) as { invoiceId: string }).invoiceId;
    const siD = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: custSc, invoiceDate: today, lines: [{ productId: pD, qty: 1, taxRatePct: 0 }] }, `siD-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    expect((await send(app, 'POST', `/api/sales/credits/${sc1}/offset`, { offsetDate: today, targetInvoiceId: siC, amountMajor: '1000' }, `off1-${sfx}`)).status).toBe(201);
    expect((await send(app, 'POST', `/api/sales/credits/${sc2}/offset`, { offsetDate: today, targetInvoiceId: siD, amountMajor: '1000' }, `off2-${sfx}`)).status).toBe(201);

    const arByUnit = await withTenantTx(appDb, org.id, async (tx) => {
      const [ar] = await tx.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.organizationId, org.id), eq(accounts.code, NOMINAL_CODES.DEBTORS)));
      const rows = await tx.select({ unit: journalLines.businessUnitId, d: journalLines.debitBaseMinor, c: journalLines.creditBaseMinor })
        .from(journalLines).innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
        .where(and(eq(journalLines.accountId, ar?.id ?? ''), eq(journalLines.partyId, custSc), inArray(journalEntries.status, ['posted', 'reversed'])));
      const map = new Map<string, bigint>();

      for (const r of rows) {
        const k = r.unit ?? 'NULL';

        map.set(k, (map.get(k) ?? 0n) + r.d - r.c);
      }

      return map;
    });

    for (const k of [buA, buB, buC, buD, 'NULL']) {
      expect(arByUnit.get(k) ?? 0n).toBe(0n);
    }

    /* 2. Codex P1#4: Refunding against fully-allocated Receipt A atomically consumes Receipt B's advance */
    const siRef1 = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: custRef, invoiceDate: today, lines: [{ productId: pA, qty: 1, taxRatePct: 0 }] }, `sir1-${sfx}`)).json()) as { invoiceId: string }).invoiceId;
    const rcpA = ((await (await send(app, 'POST', '/api/sales/tranches', { customerId: custRef, invoiceId: siRef1, paymentDate: today, amountMajor: '1000', paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, allocationMode: 'pro_rata' }, `rcpa-${sfx}`)).json()) as { receiptId: string }).receiptId;
    const rcpB = ((await (await send(app, 'POST', '/api/sales/tranches', { customerId: custRef, paymentDate: today, amountMajor: '1000', paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, allocationMode: 'pro_rata', holdAsAdvance: true }, `rcpb-${sfx}`)).json()) as { receiptId: string }).receiptId;

    expect((await send(app, 'POST', `/api/sales/receipts/${rcpA}/refund`, { refundDate: today, amountMajor: '1000', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, reason: 'Refund adv' }, `rsrA-${sfx}`)).status).toBe(201);
    const siRef2 = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: custRef, invoiceDate: today, lines: [{ productId: pA, qty: 1, taxRatePct: 0 }] }, `sir2-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    expect((await send(app, 'POST', `/api/sales/receipts/${rcpB}/allocate`, { allocationDate: today, allocationMode: 'pro_rata', invoiceAllocations: [{ invoiceId: siRef2, amountMajor: '1000' }] }, `allocB-${sfx}`)).status).toBe(400);
    /* Opus Round 4 P1: Voiding Receipt B after its advance was consumed by Receipt A's refund must also be blocked (409) */
    expect((await send(app, 'POST', `/api/sales/receipts/${rcpB}/void`, { voidDate: today, reason: 'Try void consumed advance' }, `voidB-${sfx}`)).status).toBe(409);

    /* 3. Codex P1#3 + Opus P1: Stock Adjustment Out (ADO) offset debit + Trial Balance + COA masked when hideCost */
    expect((await send(app, 'POST', '/api/inventory/adjustments', { direction: 'out', date: today, productId: pA, qty: 1, offsetAccountCode: NOMINAL_CODES.OFFICE_MAINTENANCE }, `ado-${sfx}`)).status).toBe(201);
    const pdcpId = ((await (await send(app, 'POST', '/api/banking/pdcs', { direction: 'PDCP', partyId: supId, bankAccountCode: NOMINAL_CODES.CURRENT_BANK, issuingBankName: 'HBL', chequeNumber: `CHQ-${sfx.slice(-4)}`, chequeDate: today, depositDate: today, amountMajor: '500' }, `pdc-${sfx}`)).json()) as { pdc: { id: string } }).pdc.id;
    const coaOwner = (await (await app.request('/api/accounting/accounts')).json()) as {
      sections: Array<{ id: string; code: string }>;
      accounts: Array<{ id: string; code: string; isBankOrCash: boolean; balance: number }>;
    };
    const bankSecId = coaOwner.sections.find((s) => s.code === '2309')?.id ?? '';
    const expSecId = coaOwner.sections.find((s) => s.code === '7100' || s.code === '71')?.id ?? coaOwner.sections.find((s) => s.code !== '2309')?.id ?? '';
    const existingBankId = coaOwner.accounts.find((a) => a.isBankOrCash)?.id ?? '';

    /* 4. Codex P1#1: Empty custom role named Branch Manager, PDC direction, and Account class checks */
    expect(mapRoleCapabilities('Branch Manager', {}, false)).toEqual({ actorRole: 'viewer', canOverrideWarranty: false });
    sess = { organizationId: org.id, actorId: ownerId, actorRole: 'viewer', canOverrideWarranty: false, isOrgAdmin: false, hideCostAndMargin: false, permissions: {} };
    expect((await send(app, 'POST', '/api/banking/transfers', { transferDate: today, fromAccountCode: NOMINAL_CODES.CASH_ON_HAND, toAccountCode: NOMINAL_CODES.CURRENT_BANK, amountMajor: '10', memo: 'No' })).status).toBe(403);

    sess = { ...sess, actorRole: 'clerk', permissions: { pdc_receivable: ['view', 'add', 'modify', 'void'], coa_nominals: ['view', 'add', 'modify'] } };
    expect((await send(app, 'POST', `/api/banking/pdcs/${pdcpId}/transition`, { event: 'PRESENT', actionDate: today })).status).toBe(403);
    expect((await send(app, 'POST', `/api/banking/pdcs/${pdcpId}/transition`, { event: 'VOID', actionDate: today })).status).toBe(403);
    expect((await send(app, 'POST', '/api/accounting/accounts', { code: `2309${sfx.slice(-2)}`, name: 'Sneaky Bank', sectionId: bankSecId, isBankOrCash: true })).status).toBe(403);
    expect((await send(app, 'PATCH', `/api/accounting/accounts/${existingBankId}`, { name: 'Renamed Bank' })).status).toBe(403);
    expect((await send(app, 'POST', '/api/accounting/accounts', { code: `7188${sfx.slice(-2)}`, name: 'Valid Nominal', sectionId: expSecId, isBankOrCash: false })).status).toBe(201);

    /* Verify restricted actor sees zero ADO totalDebit, empty ADO lines, zero COGS/Stock in TB & COA */
    const regMasked = (await (await app.request('/api/accounting/journals')).json()) as { journals: Array<{ id: string; voucherType: string; totalDebit: number }> };
    const adoRow = regMasked.journals.find((j) => j.voucherType === 'ADO');

    expect(adoRow?.totalDebit).toBe(0);
    const adoDetail = (await (await app.request(`/api/accounting/journals/${adoRow?.id}`)).json()) as { lines: unknown[] };

    expect(adoDetail.lines.length).toBe(0);
    const stmtMasked = (await (await app.request('/api/accounting/statements')).json()) as {
      trialBalance: { rows: Array<{ accountCode: string }> };
      nominalRows: Array<{ voucherType: string }>;
    };

    expect(stmtMasked.trialBalance.rows.some((r) => r.accountCode === NOMINAL_CODES.COGS || r.accountCode === NOMINAL_CODES.STOCK)).toBe(false);
    expect(stmtMasked.nominalRows.some((r) => r.voucherType === 'ADO')).toBe(false);
    const coaMasked = (await (await app.request('/api/accounting/accounts')).json()) as { accounts: Array<{ code: string; balance: number }> };

    expect(coaMasked.accounts.find((a) => a.code === NOMINAL_CODES.COGS)?.balance).toBe(0);
    expect(coaMasked.accounts.find((a) => a.code === NOMINAL_CODES.STOCK)?.balance).toBe(0);

    /* audit_log:view WITHOUT cost_visibility:view cannot read raw audit diffJson containing cost figures */
    sess = { ...sess, actorRole: 'clerk', hideCostAndMargin: false, permissions: { audit_log: ['view'] } };
    expect((await send(app, 'POST', '/api/reports/run', { engineId: 'governance_audit', presetName: 'audit_log' })).status).toBe(403);
    const stmtNoCostAudit = (await (await app.request('/api/accounting/statements')).json()) as { auditEvents: unknown[] };

    expect(stmtNoCostAudit.auditEvents.length).toBe(0);

    /* Custom role WITH cost_visibility:view & audit_log:view sees costs and audit log (Opus P2#2) */
    sess = { ...sess, actorRole: 'clerk', hideCostAndMargin: false, permissions: { cost_visibility: ['view'], audit_log: ['view'] } };
    const coaVis = (await (await app.request('/api/accounting/accounts')).json()) as { accounts: Array<{ code: string; balance: number }> };

    expect(coaVis.accounts.find((a) => a.code === NOMINAL_CODES.COGS)?.balance).not.toBe(0);
    expect((await send(app, 'POST', '/api/reports/run', { engineId: 'governance_audit', presetName: 'audit_log' })).status).toBe(200);

    /* 5. Codex P1#5: Fixed-rate staff creates SO omitting price and converts it cleanly; altered price still blocked */
    const [cashierRole] = await adminDb.select({ id: roles.id }).from(roles).where(and(eq(roles.organizationId, org.id), eq(roles.name, 'Counter Cashier'))).limit(1);
    const staffId = await ensureOrgOwnerUser(adminDb, org.id, `staff-${sfx}@tallymatic.pk`);

    await adminDb.update(orgMemberPolicies).set({ isOrgAdmin: false, roleId: cashierRole?.id, fixedSaleRate: true, fixedDiscount: true })
      .where(and(eq(orgMemberPolicies.organizationId, org.id), eq(orgMemberPolicies.userId, staffId)));
    sess = { organizationId: org.id, actorId: staffId, actorRole: 'clerk', canOverrideWarranty: false, isOrgAdmin: false, hideCostAndMargin: true, permissions: { sales_orders: ['view', 'add'], sales_invoices: ['view', 'add'] } };

    expect((await send(app, 'POST', '/api/sales/pipeline', { docType: 'SO', customerId: custRef, docDate: today, lines: [{ productId: pA, qty: 1, unitPriceMajor: '900', itemDiscountPct: 0, taxPct: 0 }] })).status).toBe(403);
    const validSoRes = await send(app, 'POST', '/api/sales/pipeline', { docType: 'SO', customerId: custRef, docDate: today, lines: [{ productId: pA, qty: 1, itemDiscountPct: 0, taxPct: 0 }] });

    expect(validSoRes.status).toBe(201);
    const validSoId = ((await validSoRes.json()) as { document: { id: string } }).document.id;

    expect((await send(app, 'POST', `/api/sales/orders/${validSoId}/invoice`, { invoiceDate: today }, `soinv-${sfx}`)).status).toBe(201);
  });
});
