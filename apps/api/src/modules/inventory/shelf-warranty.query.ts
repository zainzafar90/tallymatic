import { and, desc, eq, gt, sql } from 'drizzle-orm';
import {
  computeEffectiveSaleWarranty,
  evaluateLotDualClockRisk,
  SHELF_SEVERITY_RANK,
} from '@tezaccount/accounting-core';
import {
  businessUnits,
  claims,
  interUnitClearingEntries,
  inventoryCostLayers,
  products,
  stockLots,
  suppliers,
  warehouses,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber, toMinor, type WarrantyCapPolicy } from '@tezaccount/shared';
import { escapeLikeToken } from '../../infra/pagination.helper.js';
import type { ActorRole } from '../../infra/tenant-context.js';
import { resolveSupplierRmaStatus } from '../claims/supplier-rma-status.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { isCostDerivedClearing } from '../ledger/cost-mask.helper.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { claimLotSearch, loadClaimLotsTx } from './claim-lots.js';
import { loadShelfWarrantyMetaTx } from './shelf-warranty-meta.helper.js';

export async function getShelfWarrantyBoard(
  db: TezAccountDb,
  organizationId: string,
  todayIso: string,
  actor?: { actorId?: string; actorRole: ActorRole; hideCostAndMargin?: boolean; permissions?: Record<string, string[]> },
  claimPage?: { limit?: number; offset?: number; q?: string }
) {
  const claimLimit = Math.min(Math.max(claimPage?.limit ?? 50, 1), 500);
  const claimOffset = Math.max(claimPage?.offset ?? 0, 0);
  const claimNeedle = claimPage?.q?.trim().toLowerCase();
  const claimEsc = claimNeedle ? `%${escapeLikeToken(claimNeedle)}%` : null;
  const claimWhere = and(
    eq(claims.organizationId, organizationId),
    claimEsc
      ? sql`(
          LOWER(${claims.claimNumber}) LIKE ${claimEsc} ESCAPE '\\'
          OR ${claimLotSearch(claimEsc)}
          OR LOWER(COALESCE(${claims.notes}, '')) LIKE ${claimEsc} ESCAPE '\\'
          OR LOWER(${claims.reason}) LIKE ${claimEsc} ESCAPE '\\'
          OR EXISTS (SELECT 1 FROM products p WHERE p.id = ${claims.productId} AND LOWER(p.name) LIKE ${claimEsc} ESCAPE '\\')
          OR EXISTS (SELECT 1 FROM suppliers s WHERE s.id = ${claims.supplierId} AND LOWER(s.business_name) LIKE ${claimEsc} ESCAPE '\\')
          OR EXISTS (SELECT 1 FROM customers c WHERE c.id = ${claims.customerId} AND LOWER(c.business_name) LIKE ${claimEsc} ESCAPE '\\')
          OR EXISTS (SELECT 1 FROM sales_invoices si WHERE si.id = ${claims.sourceInvoiceId} AND LOWER(si.invoice_number) LIKE ${claimEsc} ESCAPE '\\')
        )`
      : undefined
  );

  return withTenantTx(db, organizationId, async (tx) => {
    const hideCost = actor
      ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
      : false;
    const [{ baseDigits }, lotRows, prodRows, unitRows, supRows, layerRows, claimRows, [claimAgg], rawClearingRows, whRows] = await Promise.all([
      resolveOrgBaseCurrencyTx(tx, organizationId),
      tx.select().from(stockLots).where(gt(stockLots.qtyRemainingBase, '0')),
      tx.select().from(products),
      tx.select().from(businessUnits),
      tx.select().from(suppliers),
      tx.select().from(inventoryCostLayers),
      tx.select().from(claims).where(claimWhere).orderBy(desc(claims.createdAt), desc(claims.id)).limit(claimLimit).offset(claimOffset),
      tx.select({ cnt: sql<number>`COUNT(*)::int`, approved: sql<string>`COALESCE(SUM(${claims.approvedAmountMinor}), 0)::text` }).from(claims).where(claimWhere),
      tx.select().from(interUnitClearingEntries),
      tx.select().from(warehouses),
    ]);
    const money = (minor: bigint) => minorToNumber(minor, baseDigits);
    const clearingRows = hideCost ? rawClearingRows.filter((c) => !isCostDerivedClearing(c)) : rawClearingRows;
    const meta = await loadShelfWarrantyMetaTx(tx, { organizationId, lotRows, layerRows, claimRows });

    const prodById = new Map(prodRows.map((row) => [row.id, row]));
    const unitById = new Map(unitRows.map((row) => [row.id, row]));
    const supById = new Map(supRows.map((row) => [row.id, row]));
    const whById = new Map(whRows.map((row) => [row.id, row]));
    const { originals, replacements } = await loadClaimLotsTx(tx, organizationId, claimRows);

    const lots = lotRows
      .map((lot) => {
        const product = prodById.get(lot.productId);
        const defaultUnit = lot.sourceDocType === 'SC' ? null : product?.defaultBusinessUnitId;
        const unitId = meta.unitByLotId.get(lot.id) ?? defaultUnit;
        const unit = unitId ? unitById.get(unitId) : null;
        const supplier = lot.supplierId ? supById.get(lot.supplierId) : null;
        const wh = whById.get(lot.warehouseId);
        const whType = wh?.warehouseType ?? 'standard';
        const qtyRemaining = Number(lot.qtyRemainingBase);
        const unitCostMinor = meta.unitCostByLotId.get(lot.id) ?? product?.purchaseCostMinor ?? 0n;
        const exactValMinor =
          meta.costValueByLotId.get(lot.id) ??
          (unitCostMinor * BigInt(Math.max(0, Math.round(qtyRemaining * 10000))) + 5000n) / 10000n;
        const risk = evaluateLotDualClockRisk(todayIso, {
          qtyRemaining, warehouseType: whType, shelfExpiryDate: lot.shelfExpiryDate, supplierWarrantyUntil: lot.supplierWarrantyUntil,
        });
        const saleSim = product
          ? computeEffectiveSaleWarranty(
              todayIso,
              { warrantyCapPolicy: product.warrantyCapPolicy as WarrantyCapPolicy, defaultCustomerWarrantyDays: product.defaultCustomerWarrantyDays, supplierWarrantyBufferDays: product.supplierWarrantyBufferDays },
              { lotId: lot.id, lotCode: lot.lotCode, receivedDate: lot.receivedDate, shelfExpiryDate: lot.shelfExpiryDate, supplierWarrantyUntil: lot.supplierWarrantyUntil }
            )
          : null;
        const linkedClaim = meta.claimByQuarantineLotId.get(lot.id) ?? null;
        const sourceDocNumber =
          (lot.sourceDocId ? meta.docNumberById.get(lot.sourceDocId) : undefined) ??
          linkedClaim?.claimNumber ??
          (lot.sourceDocId ? meta.claimNumberByJournalId.get(lot.sourceDocId) : undefined) ??
          null;

        return {
          id: lot.id, lotCode: lot.lotCode, serialNumber: lot.serialNumber, warehouseId: lot.warehouseId,
          warehouseName: wh?.name ?? 'Warehouse', warehouseType: whType,
          productId: lot.productId, productName: product?.name ?? 'Unknown Product',
          businessUnitName: unit?.name ?? (lot.sourceDocType === 'SC' ? 'Unassigned' : 'General'),
          supplierId: lot.supplierId ?? null, supplierName: supplier?.businessName ?? 'Direct Stock',
          sourceDocType: lot.sourceDocType ?? null, sourceDocNumber,
          linkedClaimId: linkedClaim?.id ?? null, linkedClaimNumber: linkedClaim?.claimNumber ?? null,
          linkedClaimOpen: linkedClaim?.isOpen ?? false,
          receivedDate: lot.receivedDate, qtyRemaining,
          unitCost: hideCost ? 0 : money(unitCostMinor),
          stockValue: hideCost ? 0 : money(exactValMinor),
          supplierWarrantyUntil: lot.supplierWarrantyUntil, shelfExpiryDate: lot.shelfExpiryDate,
          severity: risk.severity, isAtRisk: risk.isAtRisk,
          supplierDaysRemaining: risk.supplierDaysRemaining, physicalDaysRemaining: risk.physicalDaysRemaining,
          ifSoldTodayClaimExpiresAt: saleSim?.claimExpiresAt ?? null, ifSoldTodayWarning: saleSim?.warningMessage ?? null,
        };
      })
      .sort((a, b) => SHELF_SEVERITY_RANK[a.severity] - SHELF_SEVERITY_RANK[b.severity]);

    const mappedClaims = claimRows.map((claim) => {
      const product = prodById.get(claim.productId);
      const unit = unitById.get(claim.businessUnitId);
      const lotCode = claim.lotId ? originals.get(claim.lotId) ?? null : null;
      const supplier = claim.supplierId ? supById.get(claim.supplierId) : null;
      const quantity = toMinor(claim.qtyBase, 4);
      const cost = quantity > 0n ? (claim.carryingCostMinor * 10000n + quantity / 2n) / quantity : 0n;
      const claimClearings = clearingRows.filter((entry) => entry.sourceEntityType === 'claim' && entry.sourceEntityId === claim.id);

      return {
        id: claim.id, claimNumber: claim.claimNumber, claimDate: claim.claimDate,
        productName: product?.name ?? 'Product', businessUnitName: unit?.name ?? 'Division',
        lotCode, serialNumber: claim.serialNumber, qty: Number(claim.qtyBase),
        replacementLots: replacements.get(claim.id) ?? [],
        supplierId: claim.supplierId ?? null, supplierName: supplier?.businessName ?? null,
        customerName: claim.customerId ? (meta.customerNameById.get(claim.customerId) ?? null) : null,
        sourceInvoiceNumber: claim.sourceInvoiceId ? (meta.docNumberById.get(claim.sourceInvoiceId) ?? null) : null,
        quarantineLotId: claim.quarantineLotId ?? null,
        resolution: claim.resolution, approvedAmount: money(claim.approvedAmountMinor),
        unitCost: hideCost ? 0 : money(cost),
        eligibilityStatus: claim.warrantyStatusAtClaim, eligibilitySummary: claim.reason,
        supplierRmaStatus: resolveSupplierRmaStatus(claim), notes: claim.notes,
        interUnitClearings: claimClearings.map((entry) => ({
          fromUnitName: entry.fromUnitId ? (unitById.get(entry.fromUnitId)?.name ?? 'Division') : 'Shared Shop Till',
          toUnitName: entry.toUnitId ? (unitById.get(entry.toUnitId)?.name ?? 'Division') : 'Shared Shop Till',
          amount: money(entry.amountMinor),
        })),
        reason: claim.reason,
      };
    });

    return {
      lots, claims: mappedClaims,
      totalClaims: claimAgg?.cnt ?? mappedClaims.length,
      filteredApprovedTotal: money(BigInt(claimAgg?.approved ?? '0')),
    };
  });
}
