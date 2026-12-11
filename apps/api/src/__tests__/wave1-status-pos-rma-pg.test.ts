import { and, desc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { auditLogs, createDb, journalEntries, orgSmartSettings } from '@tezaccount/db';
import { formatDisplayDate } from '@tezaccount/shared';
import { createApp } from '../app.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 1: master status filter, POS dealer prices, RMA notes, DD-MM-YYYY defaults (PG 17)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('filters archived products, returns scoped POS dealer rates, persists RMA notes, and defaults dates to dd-mm-yyyy', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Wave1 ${suffix}`, slug: `w1-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `w1-${suffix}@tezaccount.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: org.id,
        actorId: ownerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      }),
    });
    const send = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, body?: unknown, key?: string) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };

      if (key) {
        headers['Idempotency-Key'] = key;
      }

      return app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    };
    const json = async <T>(res: Response): Promise<T> => {
      const text = await res.text();

      expect(res.ok, `${res.status}: ${text}`).toBe(true);

      return JSON.parse(text) as T;
    };

    /* 1. Smart settings default & legacy dd/mm/yyyy normalization */
    const initSettings = await json<{ preferences: { dateFormat: string } }>(await send('GET', '/api/settings/smart'));

    expect(initSettings.preferences.dateFormat).toBe('dd-mm-yyyy');
    expect(formatDisplayDate('2026-05-18')).toBe('18-05-2026');

    await send('PUT', '/api/settings/smart', { preferences: { dateFormat: 'dd/mm/yyyy' } });
    const normalizedSettings = await json<{ preferences: { dateFormat: string } }>(await send('GET', '/api/settings/smart'));

    expect(normalizedSettings.preferences.dateFormat).toBe('dd-mm-yyyy');

    await adminDb
      .update(orgSmartSettings)
      .set({ preferencesJson: { defaultInvoiceTemplate: 'mini', warnOnOversale: true, roundOffSales: false, dateFormat: 'dd/mm/yyyy' } })
      .where(eq(orgSmartSettings.organizationId, org.id));
    const migratedSettings = await json<{ preferences: { dateFormat: string } }>(await send('GET', '/api/settings/smart'));

    expect(migratedSettings.preferences.dateFormat).toBe('dd-mm-yyyy');

    /* 2. Masters status filter: Active / Archived / All + Unarchive */
    await json(
      await send('POST', '/api/masters/business-units', { code: `W1U-${suffix}`, name: 'Panels Division' }, `w1-u-${suffix}`)
    );
    const p1 = (await json<{ product: { id: string } }>(
      await send('POST', '/api/masters/products', {
        code: `W1-A-${suffix}`, name: 'Wave1 Active Panel', salePriceMajor: '5000', purchaseCostMajor: '3500',
        defaultSupplierWarrantyDays: 180, defaultCustomerWarrantyDays: 90,
      }, `w1-p1-${suffix}`)
    )).product.id;
    const p2 = (await json<{ product: { id: string } }>(
      await send('POST', '/api/masters/products', {
        code: `W1-B-${suffix}`, name: 'Wave1 Archived Panel', salePriceMajor: '4000', purchaseCostMajor: '2500',
      }, `w1-p2-${suffix}`)
    )).product.id;

    await json(await send('PATCH', `/api/masters/products/${p2}`, { status: 'inactive' }));

    const activeList = await json<{ products: Array<{ id: string }> }>(
      await send('GET', '/api/masters?entity=products&status=active&limit=50')
    );
    const archivedList = await json<{ products: Array<{ id: string }> }>(
      await send('GET', '/api/masters?entity=products&status=archived&limit=50')
    );
    const allList = await json<{ products: Array<{ id: string }> }>(
      await send('GET', '/api/masters?entity=products&status=all&limit=50')
    );

    expect(activeList.products.map((p) => p.id)).toContain(p1);
    expect(activeList.products.map((p) => p.id)).not.toContain(p2);
    expect(archivedList.products.map((p) => p.id)).toEqual([p2]);
    expect(allList.products.map((p) => p.id)).toEqual(expect.arrayContaining([p1, p2]));

    await json(await send('PATCH', `/api/masters/products/${p2}`, { status: 'active' }));
    const restoredList = await json<{ products: Array<{ id: string }> }>(
      await send('GET', '/api/masters?entity=products&status=active&limit=50')
    );

    expect(restoredList.products.map((p) => p.id)).toContain(p2);

    /* 3. POS customer price list lookup matches checkout charge */
    const supplierId = (await json<{ supplier: { id: string } }>(
      await send('POST', '/api/masters/suppliers', { accountNumber: `W1S-${suffix}`, businessName: 'Wave1 Supplier' }, `w1-s-${suffix}`)
    )).supplier.id;
    const customerId = (await json<{ customer: { id: string } }>(
      await send('POST', '/api/masters/customers', { accountNumber: `W1C-${suffix}`, businessName: 'Wave1 Dealer' }, `w1-c-${suffix}`)
    )).customer.id;

    await json(
      await send('POST', '/api/purchases/bills', {
        supplierId, billDate: '2026-06-01', lines: [{ productId: p1, qty: 5, unitCostMajor: '3500', taxRatePct: 0 }],
      }, `w1-vi-${suffix}`)
    );

    const plId = (await json<{ priceList: { id: string } }>(
      await send('POST', '/api/inventory/price-lists', {
        name: `Dealer-${suffix}`,
        items: [{ productId: p1, customPriceMajor: '4200', overrideDiscounts: false }],
        customerIds: [customerId],
      })
    )).priceList.id;

    expect(plId).toBeTruthy();

    const posRates = await json<{ priceListName: string | null; rates: Record<string, number> }>(
      await send('GET', `/api/pos/customer-prices/${customerId}?productIds=${p1},${p2}`)
    );

    expect(posRates.priceListName).toBe(`Dealer-${suffix}`);
    expect(posRates.rates).toEqual({ [p1]: 4200 });

    const posSale = await json<{ receipt: { invoiceId: string; total: number } }>(
      await send('POST', '/api/pos/checkout', {
        customerId,
        saleDate: '2026-06-05',
        paymentMode: 'cash',
        tenderedMajor: '4200',
        clientOfflineId: `w1-pos-${suffix}`,
        lines: [{ productId: p1, qty: 1, taxRatePct: 0 }],
      }, `w1-pos-${suffix}`)
    );

    expect(posSale.receipt.total).toBe(4200);

    /* 4. Supplier RMA persists notes into journal memo and audit log */
    const invDetail = await json<{ lines: Array<{ id: string }> }>(
      await send('GET', `/api/sales/invoices/${posSale.receipt.invoiceId}/detail`)
    );
    const claimRes = await json<{ claimId: string }>(
      await send('POST', '/api/claims', {
        customerId,
        invoiceId: posSale.receipt.invoiceId,
        invoiceLineId: invDetail.lines[0]?.id ?? '',
        claimDate: '2026-06-06',
        qty: 1,
        resolution: 'invoice_credit',
        approvedAmountMajor: '4200',
        reason: 'Dead pixel on display',
      }, `w1-clm-${suffix}`)
    );
    const rmaNote = 'Factory batch replacement approved by Nadeem';

    await json(
      await send('POST', '/api/claims/settle-rma', {
        claimId: claimRes.claimId,
        settledDate: '2026-06-07',
        outcome: 'supplier_credit',
        supplierId,
        notes: rmaNote,
      }, `w1-rma-${suffix}`)
    );

    const [rmaJournal] = await adminDb
      .select({ memo: journalEntries.memo })
      .from(journalEntries)
      .where(and(eq(journalEntries.organizationId, org.id), eq(journalEntries.voucherType, 'CLM')))
      .orderBy(desc(journalEntries.createdAt))
      .limit(1);
    const [rmaAudit] = await adminDb
      .select({ diffJson: auditLogs.diffJson })
      .from(auditLogs)
      .where(and(eq(auditLogs.organizationId, org.id), eq(auditLogs.entityType, 'supplier_rma'), eq(auditLogs.entityId, claimRes.claimId)))
      .limit(1);

    expect(rmaJournal?.memo).toContain(rmaNote);
    expect((rmaAudit?.diffJson as { notes?: string } | null)?.notes).toBe(rmaNote);
  });
});
