import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  createDb,
  invoiceUnitSlices,
  journalEntries,
  receiptUnitAllocations,
  salesInvoices,
  withTenantTx,
} from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function send(app: ReturnType<typeof createApp>, method: 'POST' | 'PATCH', path: string, body: unknown, idem?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  if (idem) {
    headers['Idempotency-Key'] = idem;
  }

  return app.request(path, { method, headers, body: JSON.stringify(body) });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Audit Remediation — Credit Offsets, Advance WHT & Void, Bank Reversals', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('blocks legacy & refunded SC double-spend, posts cross-division offset GL, and cleanly voids multi-step WHT advances', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Audit Acct ${sfx}`, slug: `aa-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `aa-${sfx}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });

    const buA = ((await (await send(app, 'POST', '/api/masters/business-units', { code: 'PNL', name: 'Panels', priorityRank: 1 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const buB = ((await (await send(app, 'POST', '/api/masters/business-units', { code: 'BAT', name: 'Batteries', priorityRank: 2 })).json()) as { businessUnit: { id: string } }).businessUnit.id;
    const custId = ((await (await send(app, 'POST', '/api/masters/customers', { businessName: 'Audit Buyer', termDays: 0 })).json()) as { customer: { id: string } }).customer.id;
    const prodA = ((await (await send(app, 'POST', '/api/masters/products', { code: `PA-${sfx.slice(-4)}`, name: 'OLED Panel', defaultBusinessUnitId: buA, purchaseCostMajor: '500', salePriceMajor: '1000' })).json()) as { product: { id: string } }).product.id;
    const prodB = ((await (await send(app, 'POST', '/api/masters/products', { code: `PB-${sfx.slice(-4)}`, name: 'Cell Battery', defaultBusinessUnitId: buB, purchaseCostMajor: '500', salePriceMajor: '1000' })).json()) as { product: { id: string } }).product.id;

    expect((await send(app, 'POST', '/api/inventory/adjustments', { direction: 'in', date: today, productId: prodA, qty: 10, unitCostMajor: '500' }, `adjA-${sfx}`)).status).toBe(201);
    expect((await send(app, 'POST', '/api/inventory/adjustments', { direction: 'in', date: today, productId: prodB, qty: 10, unitCostMajor: '500' }, `adjB-${sfx}`)).status).toBe(201);

    /* 1. Pre-branch SC already applied to unpaid SI-1 cannot be double-spent even if credited_minor=0 */
    const siUnpaid = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: custId, invoiceDate: today, lines: [{ productId: prodA, qty: 1, taxRatePct: 0 }] }, `siu-${sfx}`)).json()) as { invoiceId: string }).invoiceId;
    const scLegacy = ((await (await send(app, 'POST', '/api/sales/credits', { invoiceId: siUnpaid, creditDate: today, restockType: 'good_stock', lines: [{ productId: prodA, qty: 1 }] }, `scl-${sfx}`)).json()) as { credit: { id: string } }).credit.id;
    const siTarget = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: custId, invoiceDate: today, lines: [{ productId: prodB, qty: 2, taxRatePct: 0 }] }, `sit-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    await withTenantTx(appDb, org.id, async (tx) => {
      await tx.update(salesInvoices).set({ creditedMinor: 0n }).where(eq(salesInvoices.id, scLegacy));
    });
    expect((await send(app, 'POST', `/api/sales/credits/${scLegacy}/offset`, { offsetDate: today, targetInvoiceId: siTarget }, `off-leg-${sfx}`)).status).toBe(400);

    /* 2. Paid SI -> SC -> Refunded via RSR -> new open SI -> refunded SC cannot be spent again */
    const cust2Id = ((await (await send(app, 'POST', '/api/masters/customers', { businessName: 'Refund Audit Buyer', termDays: 0 })).json()) as { customer: { id: string } }).customer.id;
    const siPaid = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: cust2Id, invoiceDate: today, lines: [{ productId: prodA, qty: 1, taxRatePct: 0 }] }, `sip-${sfx}`)).json()) as { invoiceId: string }).invoiceId;
    const payPaid = ((await (await send(app, 'POST', '/api/sales/tranches', { customerId: cust2Id, invoiceId: siPaid, paymentDate: today, amountMajor: '1000', paymentMode: 'cash', bankAccountCode: '230901', allocationMode: 'pro_rata' }, `srp-${sfx}`)).json()) as { receiptId: string }).receiptId;
    const scRefunded = ((await (await send(app, 'POST', '/api/sales/credits', { invoiceId: siPaid, creditDate: today, restockType: 'good_stock', lines: [{ productId: prodA, qty: 1 }] }, `scr-${sfx}`)).json()) as { credit: { id: string } }).credit.id;

    expect((await send(app, 'POST', `/api/sales/receipts/${payPaid}/refund`, { refundDate: today, amountMajor: '1000', bankAccountCode: '230901', reason: 'Customer refund' }, `rsr-${sfx}`)).status).toBe(201);
    const siAfterRefund = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: cust2Id, invoiceDate: today, lines: [{ productId: prodB, qty: 1, taxRatePct: 0 }] }, `siar-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    expect((await send(app, 'POST', `/api/sales/credits/${scRefunded}/offset`, { offsetDate: today, targetInvoiceId: siAfterRefund }, `off-ref-${sfx}`)).status).toBe(400);

    /* 3. Cross-division SC (Div A -> Div B) posts JN + SC_OFFSET allocation and reduces aged debtors */
    const siDivA = ((await (await send(app, 'POST', '/api/sales/invoices', { customerId: custId, invoiceDate: today, lines: [{ productId: prodA, qty: 1, taxRatePct: 0 }] }, `sida-${sfx}`)).json()) as { invoiceId: string }).invoiceId;

    expect((await send(app, 'POST', '/api/sales/tranches', { customerId: custId, invoiceId: siDivA, paymentDate: today, amountMajor: '1000', paymentMode: 'cash', bankAccountCode: '230901', allocationMode: 'pro_rata' }, `srda-${sfx}`)).status).toBe(201);
    const scDivA = ((await (await send(app, 'POST', '/api/sales/credits', { invoiceId: siDivA, creditDate: today, restockType: 'good_stock', lines: [{ productId: prodA, qty: 1 }] }, `scda-${sfx}`)).json()) as { credit: { id: string } }).credit.id;
    const offOk = await send(app, 'POST', `/api/sales/credits/${scDivA}/offset`, { offsetDate: today, targetInvoiceId: siTarget, amountMajor: '1000' }, `off-ok-${sfx}`);

    expect(offOk.status, await offOk.clone().text()).toBe(201);
    const offBody = (await offOk.json()) as { offset: { journalNo: string; invoiceBalanceDue: number } };

    expect(offBody.offset.journalNo).toContain('JN-');
    expect(offBody.offset.invoiceBalanceDue).toBe(1000);

    const aged = (await (await send(app, 'POST', '/api/reports/run', { engineId: 'receivables_aging', presetName: 'Aged Debtors Summary', variant: 'aged_debtors', toDate: today, basis: 'accrual' })).json()) as { report: { rows: Array<{ party: string; total: number }> } };
    const buyerRow = aged.report.rows.find((r) => r.party === 'Audit Buyer');

    expect(buyerRow?.total).toBe(1000);

    /* 4. Hold-as-advance with WHT -> allocate in 2 steps to same invoice -> void reverses all JNs and restores slice */
    const advRes = await send(app, 'POST', '/api/sales/tranches', {
      customerId: custId, paymentDate: today, amountMajor: '800', whtMajor: '200',
      paymentMode: 'cash', bankAccountCode: '230901', allocationMode: 'pro_rata', holdAsAdvance: true,
    }, `adv-${sfx}`);

    expect(advRes.status, await advRes.clone().text()).toBe(201);
    const advId = ((await advRes.json()) as { receiptId: string }).receiptId;

    expect((await send(app, 'POST', `/api/sales/receipts/${advId}/allocate`, { allocationDate: today, allocationMode: 'pro_rata', invoiceAllocations: [{ invoiceId: siTarget, amountMajor: '500' }] }, `al1-${sfx}`)).status).toBe(201);
    expect((await send(app, 'POST', `/api/sales/receipts/${advId}/allocate`, { allocationDate: today, allocationMode: 'pro_rata', invoiceAllocations: [{ invoiceId: siTarget, amountMajor: '500' }] }, `al2-${sfx}`)).status).toBe(201);

    const whtCheck = await withTenantTx(appDb, org.id, async (tx) =>
      tx.select().from(receiptUnitAllocations).where(and(eq(receiptUnitAllocations.settlementType, 'SR'), eq(receiptUnitAllocations.settlementId, advId)))
    );

    expect(whtCheck.reduce((s, r) => s + (r.cashAmountMinor ?? 0n), 0n)).toBe(80000n);

    expect((await send(app, 'POST', `/api/sales/receipts/${advId}/void`, { voidDate: today, reason: 'Void test' }, `vadv-${sfx}`)).status).toBe(200);

    const postVoid = await withTenantTx(appDb, org.id, async (tx) => {
      const [sl] = await tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.documentType, 'SI'), eq(invoiceUnitSlices.documentId, siTarget)));
      const allocJns = await tx.select().from(journalEntries).where(and(eq(journalEntries.sourceEntityType, 'sales_receipt_allocation'), eq(journalEntries.sourceEntityId, advId)));

      return { sl, allocJns };
    });

    expect(postVoid.sl?.paidAmountMinor).toBe(0n);
    expect(postVoid.sl?.remainingAmountMinor).toBe(100000n);
    expect(postVoid.allocJns.every((j) => j.status === 'reversed')).toBe(true);

    /* 5. Bank statement & recon include reversed journals (net 0) and block backdated recon */
    const ov = (await (await app.request('/api/banking/overview')).json()) as { bankAccounts: Array<{ id: string; code: string }> };
    const bank2Id = ov.bankAccounts.find((b) => b.code === '230902')?.id ?? '';

    expect((await send(app, 'POST', '/api/banking/vouchers', { docType: 'ER', voucherDate: today, amountMajor: '5000', bankAccountCode: '230902', offsetAccountCode: '410101', memo: 'Rev test' }, `errev-${sfx}`)).status).toBe(201);
    const jList = (await (await app.request('/api/accounting/journals')).json()) as { journals: Array<{ id: string; voucherType: string }> };
    const erJId = jList.journals.find((j) => j.voucherType === 'ER')?.id ?? '';

    expect((await send(app, 'POST', `/api/accounting/journals/${erJId}/reverse`, { reversalDate: today, reason: 'Err' }, `revj-${sfx}`)).status).toBe(201);
    const ledg = (await (await app.request(`/api/banking/accounts/${bank2Id}/ledger`)).json()) as { closingBalance: number; rows: unknown[] };

    expect(ledg.closingBalance).toBe(0);
    expect(ledg.rows.length).toBe(2);

    const recWs = (await (await app.request(`/api/banking/accounts/${bank2Id}/reconciliation?asOfDate=${today}`)).json()) as { bookBalance: number; unreconciledLines: Array<{ id: string }> };

    expect(recWs.bookBalance).toBe(0);
    expect((await send(app, 'POST', '/api/banking/reconciliations', { bankAccountId: bank2Id, statementDate: today, statementBalanceMajor: '0', reconciledLineIds: recWs.unreconciledLines.map((l) => l.id) }, `r1-${sfx}`)).status).toBe(201);
    expect((await send(app, 'POST', '/api/banking/reconciliations', { bankAccountId: bank2Id, statementDate: '2020-01-01', statementBalanceMajor: '0', reconciledLineIds: [] }, `rback-${sfx}`)).status).toBe(400);
  });
});
