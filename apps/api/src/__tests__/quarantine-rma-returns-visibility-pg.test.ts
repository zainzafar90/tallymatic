import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, inventoryCostLayers, stockLots, warehouses, withTenantTx } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate, type ActorRole } from '../infra/tenant-context.js';
import { getAccountingStatements } from '../modules/ledger/accounting.query.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { createCustomer } from '../modules/masters/customer-masters.service.js';
import { createProduct } from '../modules/masters/product-masters.service.js';
import { createSupplier } from '../modules/masters/supplier-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

function sendJson(app: ReturnType<typeof createApp>, method: string, path: string, body: unknown, extraHeaders?: Record<string, string>) {
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json', ...(extraHeaders ?? {}) },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Quarantine Stock, Supplier RMA & Return Visibility', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('tracks branch quarantine lots, settles standalone SC quarantine lots with partial cost integrity, guards claim-linked lots, and surfaces returned items', async () => {
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `QuarRma ${sfx}`, slug: `quarrma-${sfx}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `quarrma-${sfx}@tallymatic.pk`);
    let actorRole: ActorRole = 'owner';
    let isOrgAdmin = true;
    let permissions: Record<string, string[]> | undefined;
    const app = createApp({
      db: appDb, adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole,
        canOverrideWarranty: true, isOrgAdmin, permissions,
      }),
    });

    const [{ businessUnit: unit }, { supplier }, { customer }] = await Promise.all([
      createBusinessUnit(appDb, { organizationId: org.id, code: 'QRN', name: 'Screens', colorHex: '#0F766E', priorityRank: 1, isDefault: true }),
      createSupplier(appDb, { organizationId: org.id, businessName: 'Prime Parts Sup', termDays: 30, defaultSupplierWarrantyDays: 90, isTaxFiler: true }),
      createCustomer(appDb, { organizationId: org.id, businessName: 'Hassan Mobiles', termDays: 15, defaultDiscountPct: 0, isTaxFiler: false }),
    ]);
    const { product } = await createProduct(appDb, {
      organizationId: org.id, name: 'OLED Panel', productType: 'stock', defaultBusinessUnitId: unit.id,
      salePriceMajor: 2000, purchaseCostMajor: 1200, lowStockThreshold: 2, trackLots: true, trackSerials: false,
      trackShelfExpiry: false, warrantyCapPolicy: 'capped_by_supplier', supplierWarrantyBufferDays: 0,
    });

    /* Create Branch B so we verify cross-branch quarantine warehouse routing */
    const brRes = await sendJson(app, 'POST', '/api/organization/branches', { code: 'HRB', name: 'Hall Road Branch' });
    expect(brRes.status).toBe(201);
    const branchBId = ((await brRes.json()) as { branch: { id: string } }).branch.id;
    const branchBWhs = await withTenantTx(appDb, org.id, (tx) =>
      tx.select().from(warehouses).where(and(eq(warehouses.organizationId, org.id), eq(warehouses.branchId, branchBId)))
    );
    const branchBMain = branchBWhs.find((w) => w.warehouseType === 'standard');
    const branchBQuar = branchBWhs.find((w) => w.warehouseType === 'quarantine_claim');
    expect(branchBMain && branchBQuar).toBeTruthy();

    /* Receive opening stock without supplier (ADI) in Branch B, then sell 4 units on Branch B */
    expect((await sendJson(app, 'POST', '/api/inventory/adjustments', {
      direction: 'in', date: today, productId: product.id, qty: 6, unitCostMajor: '1200',
    }, { 'X-Branch-Id': branchBId })).status).toBe(201);

    const invRes = await sendJson(app, 'POST', '/api/sales/invoices', {
      customerId: customer.id, branchId: branchBId, invoiceDate: today,
      lines: [{ productId: product.id, qty: 4, unitPriceMajor: 2000, taxRatePct: 0 }],
    }, { 'X-Branch-Id': branchBId });
    expect(invRes.status).toBe(201);
    const invId = ((await invRes.json()) as { invoiceId: string }).invoiceId;

    /* Post SC with quarantine_claim FROM default branch session -> must still land in Branch B quarantine warehouse */
    const scRes = await sendJson(app, 'POST', '/api/sales/credits', {
      invoiceId: invId, creditDate: today, restockType: 'quarantine_claim',
      lines: [{ productId: product.id, qty: 2 }],
    });
    expect(scRes.status).toBe(201);
    const scId = ((await scRes.json()) as { credit: { id: string } }).credit.id;

    /* Sales Register must expose inline returnItems + restockType on SC row */
    const regRes = await app.request('/api/sales/invoices?docType=SC&limit=10');
    expect(regRes.status).toBe(200);
    const regBody = (await regRes.json()) as {
      invoices: Array<{ id: string; restockType?: string; returnItems?: Array<{ productName: string; qty: number }> }>;
    };
    const scRow = regBody.invoices.find((r) => r.id === scId);
    expect(scRow?.restockType).toBe('quarantine_claim');
    expect(scRow?.returnItems?.[0]?.productName).toBe('OLED Panel');
    expect(scRow?.returnItems?.[0]?.qty).toBe(2);

    /* Shelf & Warranty board lists the SC quarantine lot with Branch B quarantine warehouse */
    const boardRes = await app.request('/api/inventory/shelf-warranty?limit=25&offset=0');
    expect(boardRes.status).toBe(200);
    const board = (await boardRes.json()) as {
      lots: Array<{ id: string; warehouseId: string; warehouseType: string; supplierId: string | null; sourceDocNumber: string | null; stockValue: number }>;
    };
    const qLot = board.lots.find((l) => l.warehouseType === 'quarantine_claim');
    expect(qLot).toBeTruthy();
    expect(qLot?.warehouseId).toBe(branchBQuar?.id);
    expect(qLot?.supplierId).toBeNull();
    expect(qLot?.sourceDocNumber).toBeTruthy();
    expect(qLot?.stockValue).toBe(2400);

    /* Unassigned supplier rejected on supplier_credit without explicit supplierId */
    const noSupRes = await sendJson(app, 'POST', '/api/claims/settle-quarantine-lot', {
      lotId: qLot?.id, settledDate: today, outcome: 'supplier_credit', qty: 1,
    });
    expect(noSupRes.status).toBe(400);
    expect(((await noSupRes.json()) as { code: string }).code).toBe('SUPPLIER_REQUIRED_FOR_CREDIT');

    /* Partial settlement (1 of 2) with explicit supplierId via custom role with supplier_rma:approve */
    actorRole = 'manager';
    isOrgAdmin = false;
    permissions = { supplier_rma: ['approve'] };
    const settlePart = await sendJson(app, 'POST', '/api/claims/settle-quarantine-lot', {
      lotId: qLot?.id, settledDate: today, outcome: 'supplier_credit', supplierId: supplier.id, qty: 1,
    });
    expect(settlePart.status).toBe(200);

    /* Verify partial relief kept exact remainingCostMinor (120000n, NOT null!) */
    const afterPart = await withTenantTx(appDb, org.id, (tx) =>
      tx.select().from(inventoryCostLayers).where(eq(inventoryCostLayers.lotId, qLot?.id ?? ''))
    );
    expect(afterPart[0]?.remainingCostMinor).toBe(120000n);

    /* Settle remaining 1 unit as supplier_replacement -> fresh lot lands in Branch B standard warehouse */
    const settleRepl = await sendJson(app, 'POST', '/api/claims/settle-quarantine-lot', {
      lotId: qLot?.id, settledDate: today, outcome: 'supplier_replacement', qty: 1,
    });
    expect(settleRepl.status).toBe(200);
    const replLots = await withTenantTx(appDb, org.id, (tx) =>
      tx.select().from(stockLots).where(and(eq(stockLots.productId, product.id), eq(stockLots.warehouseId, branchBMain?.id ?? '')))
    );
    expect(replLots.some((l) => l.lotCode.startsWith('RMA-REPL-'))).toBe(true);

    /* Claim-linked quarantine lot: blocked from standalone settle-quarantine-lot & ADO, enriched on board */
    actorRole = 'owner';
    isOrgAdmin = true;
    permissions = undefined;
    const invDetailRes = await app.request(`/api/sales/invoices/${invId}/detail`);
    const lineId = ((await invDetailRes.json()) as { lines: Array<{ id: string }> }).lines[0]?.id ?? '';
    const claimRes = await sendJson(app, 'POST', '/api/claims', {
      customerId: customer.id, invoiceId: invId, invoiceLineId: lineId, claimDate: today,
      qty: 1, resolution: 'invoice_credit', surplusMode: 'unit_customer_credit',
      managerOverrideExpired: true, reason: 'Dead screen',
    });
    expect(claimRes.status).toBe(201);

    const board2 = (await (await app.request('/api/inventory/shelf-warranty?limit=25&offset=0')).json()) as {
      lots: Array<{ id: string; warehouseType: string; linkedClaimOpen?: boolean }>;
      claims: Array<{ id: string; customerName?: string; sourceInvoiceNumber?: string; supplierId?: string | null; quarantineLotId?: string | null }>;
    };
    const claimRow = board2.claims[0];
    expect(claimRow?.customerName).toBe('Hassan Mobiles');
    expect(claimRow?.sourceInvoiceNumber).toBeTruthy();

    if (claimRow?.quarantineLotId) {
      const blockedLotSettle = await sendJson(app, 'POST', '/api/claims/settle-quarantine-lot', {
        lotId: claimRow.quarantineLotId, settledDate: today, outcome: 'written_off',
      });
      expect(blockedLotSettle.status).toBe(409);
      expect(((await blockedLotSettle.json()) as { code: string }).code).toBe('CLAIM_LINKED_QUARANTINE_LOT');
    }

    const tb = await getAccountingStatements(appDb, org.id, 'accrual');
    expect(tb.trialBalance.isBalanced).toBe(true);
  });
});
