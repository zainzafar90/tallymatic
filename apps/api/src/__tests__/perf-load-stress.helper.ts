import { eq } from 'drizzle-orm';
import {
  accounts, createDb, customers, inventoryCostLayers, journalEntries, journalLines,
  products, salesInvoices, stockLots, withTenantTx,
} from '@tallymatic/db';
import { createApp } from '../app.js';
import { resolveTenantDefaultsTx } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

export async function postJson(app: ReturnType<typeof createApp>, path: string, body: unknown, idemKey?: string): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  if (idemKey) {
    headers['Idempotency-Key'] = idemKey;
  }

  return app.request(path, { method: 'POST', headers, body: JSON.stringify(body) });
}

export async function getReq(app: ReturnType<typeof createApp>, path: string): Promise<Response> {
  return app.request(path);
}

export async function createStressApp(adminDb: ReturnType<typeof createDb>, appDb: ReturnType<typeof createDb>, tag: string) {
  const suffix = `${tag}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const { org } = await bootstrapTenantOrg(adminDb, { name: `Perf ${suffix}`, slug: suffix });
  const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `${suffix}@tallymatic.pk`);
  const app = createApp({
    db: appDb,
    adminDb,
    resolveSession: async () => ({
      organizationId: org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
    }),
  });

  return { org, app, suffix };
}

export async function seedScaleTenant(appDb: ReturnType<typeof createDb>, orgId: string, today: string) {
  return withTenantTx(appDb, orgId, async (tx) => {
    const defaults = await resolveTenantDefaultsTx(tx, orgId);
    const acctRows = await tx.select().from(accounts).where(eq(accounts.organizationId, orgId));
    const idByCode = new Map(acctRows.map((a) => [a.code, a.id]));
    const custRows = await tx
      .insert(customers)
      .values(
        Array.from({ length: 50 }, (_, i) => ({
          organizationId: orgId, accountNumber: `SC-${i + 1}`, businessName: `Shop ${i + 1}`, termDays: 30, creditLimitMinor: 9_000_000n,
        }))
      )
      .returning();
    const prodRows = await tx
      .insert(products)
      .values(
        Array.from({ length: 300 }, (_, i) => ({
          organizationId: orgId, code: `SKU-${i + 1}`, name: `Part ${i + 1}`, purchaseCostMinor: 50_000n, salePriceMinor: 80_000n,
        }))
      )
      .returning();

    await tx.insert(stockLots).values(
      prodRows.flatMap((p, i) => [
        { organizationId: orgId, productId: p.id, warehouseId: defaults.mainWarehouseId, lotCode: `L-ACT-${i}`, receivedDate: today, qtyReceivedBase: '10', qtyRemainingBase: '10' },
        { organizationId: orgId, productId: p.id, warehouseId: defaults.mainWarehouseId, lotCode: `L-DEP-${i}`, receivedDate: today, qtyReceivedBase: '5', qtyRemainingBase: '0' },
      ])
    );
    await tx.insert(inventoryCostLayers).values(
      prodRows.map((p) => ({
        organizationId: orgId, productId: p.id, warehouseId: defaults.mainWarehouseId, layerDate: today,
        sourceType: 'opening_stock' as const, sourceId: p.id,
        qtyInBase: '10', qtyRemainingBase: '10', unitCostMinor: 50_000n, landedCostPerUnitMinor: 0n, remainingCostMinor: 500_000n,
      }))
    );

    const entries = await tx
      .insert(journalEntries)
      .values(
        Array.from({ length: 150 }, (_, i) => ({
          organizationId: orgId, branchId: defaults.branchId, voucherType: 'SI' as const, voucherNo: `SI-SC-${i + 1}`, entryDate: today, status: 'draft' as const,
        }))
      )
      .returning();

    const debtorsId = idByCode.get(NOMINAL_CODES.DEBTORS) ?? '';
    const salesId = idByCode.get(NOMINAL_CODES.SALES_INCOME) ?? '';
    const cogsId = idByCode.get(NOMINAL_CODES.COGS) ?? '';
    const stockId = idByCode.get(NOMINAL_CODES.STOCK) ?? '';

    await tx.insert(journalLines).values(
      entries.flatMap((je) => [
        { organizationId: orgId, journalEntryId: je.id, lineNo: 1, accountId: debtorsId, debitBaseMinor: 80_000n, creditBaseMinor: 0n, debitTxnMinor: 80_000n, creditTxnMinor: 0n },
        { organizationId: orgId, journalEntryId: je.id, lineNo: 2, accountId: salesId, debitBaseMinor: 0n, creditBaseMinor: 80_000n, debitTxnMinor: 0n, creditTxnMinor: 80_000n },
        { organizationId: orgId, journalEntryId: je.id, lineNo: 3, accountId: cogsId, debitBaseMinor: 50_000n, creditBaseMinor: 0n, debitTxnMinor: 50_000n, creditTxnMinor: 0n },
        { organizationId: orgId, journalEntryId: je.id, lineNo: 4, accountId: stockId, debitBaseMinor: 0n, creditBaseMinor: 50_000n, debitTxnMinor: 0n, creditTxnMinor: 50_000n },
      ])
    );
    await tx.update(journalEntries).set({ status: 'posted' }).where(eq(journalEntries.organizationId, orgId));
    await tx.insert(salesInvoices).values(
      entries.map((je, i) => ({
        organizationId: orgId, branchId: defaults.branchId, customerId: custRows[i % custRows.length]?.id ?? '', docType: 'SI' as const,
        invoiceNumber: `SI-SC-${i + 1}`, invoiceDate: today, dueDate: today, subtotalMinor: 80_000n, totalMinor: 80_000n, balanceDueMinor: 80_000n, status: 'approved' as const, journalEntryId: je.id,
      }))
    );

    return { acctRows };
  });
}
