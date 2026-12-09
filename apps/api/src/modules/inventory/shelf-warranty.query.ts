import { and, desc, eq, gt, sql } from 'drizzle-orm';
import {
  computeEffectiveSaleWarranty,
  evaluateLotDualClockRisk,
  SHELF_SEVERITY_RANK,
} from '@tallymatic/accounting-core';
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
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber, type WarrantyCapPolicy } from '@tallymatic/shared';
import { escapeLikeToken } from '../../infra/pagination.helper.js';
import type { ActorRole } from '../../infra/tenant-context.js';
import { isCostDerivedClearing } from '../ledger/cost-mask.helper.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';

function resolveClaimRmaStatus(claim: typeof claims.$inferSelect): string {
  if (claim.claimStatus === 'settled') {
    return claim.resolution;
  }

  if (claim.warrantyStatusAtClaim === 'valid') {
    return 'open_with_supplier';
  }

  return 'unrecoverable';
}

export async function getShelfWarrantyBoard(
  db: TallymaticDb,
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
      ? sql`(LOWER(${claims.claimNumber}) LIKE ${claimEsc} ESCAPE '\\' OR LOWER(${claims.reason}) LIKE ${claimEsc} ESCAPE '\\' OR EXISTS (SELECT 1 FROM products p WHERE p.id = ${claims.productId} AND LOWER(p.name) LIKE ${claimEsc} ESCAPE '\\'))`
      : undefined
  );

  return withTenantTx(db, organizationId, async (tx) => {
    const hideCost = actor
      ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
      : false;
    const lotRows = await tx.select().from(stockLots).where(gt(stockLots.qtyRemainingBase, '0'));
    const prodRows = await tx.select().from(products);
    const unitRows = await tx.select().from(businessUnits);
    const supRows = await tx.select().from(suppliers);
    const layerRows = await tx.select().from(inventoryCostLayers);
    const claimRows = await tx.select().from(claims).where(claimWhere).orderBy(desc(claims.createdAt), desc(claims.id)).limit(claimLimit).offset(claimOffset);
    const [claimAgg] = await tx
      .select({ cnt: sql<number>`COUNT(*)::int`, approved: sql<string>`COALESCE(SUM(${claims.approvedAmountMinor}), 0)::text` })
      .from(claims)
      .where(claimWhere);
    const rawClearingRows = await tx.select().from(interUnitClearingEntries);
    const clearingRows = hideCost ? rawClearingRows.filter((c) => !isCostDerivedClearing(c)) : rawClearingRows;
    const whRows = await tx.select().from(warehouses);

    const prodById = new Map(prodRows.map((row) => [row.id, row]));
    const unitById = new Map(unitRows.map((row) => [row.id, row]));
    const supById = new Map(supRows.map((row) => [row.id, row]));
    const whById = new Map(whRows.map((row) => [row.id, row]));
    const costByLotId = new Map<string, bigint>();

    for (const layer of layerRows) {
      if (layer.lotId) {
        costByLotId.set(layer.lotId, layer.unitCostMinor);
      }
    }

    const lotById = new Map(lotRows.map((row) => [row.id, row]));

    const lots = lotRows
      .map((lot) => {
        const product = prodById.get(lot.productId);
        const unit = product?.defaultBusinessUnitId ? unitById.get(product.defaultBusinessUnitId) : null;
        const supplier = lot.supplierId ? supById.get(lot.supplierId) : null;
        const qtyRemaining = Number(lot.qtyRemainingBase);
        const unitCostMinor = costByLotId.get(lot.id) ?? product?.purchaseCostMinor ?? 0n;
        const whType = whById.get(lot.warehouseId)?.warehouseType ?? 'standard';
        const risk = evaluateLotDualClockRisk(todayIso, {
          qtyRemaining,
          warehouseType: whType,
          shelfExpiryDate: lot.shelfExpiryDate,
          supplierWarrantyUntil: lot.supplierWarrantyUntil,
        });

        const saleSim = product
          ? computeEffectiveSaleWarranty(
              todayIso,
              {
                warrantyCapPolicy: product.warrantyCapPolicy as WarrantyCapPolicy,
                defaultCustomerWarrantyDays: product.defaultCustomerWarrantyDays,
                supplierWarrantyBufferDays: product.supplierWarrantyBufferDays,
              },
              {
                lotId: lot.id,
                lotCode: lot.lotCode,
                receivedDate: lot.receivedDate,
                shelfExpiryDate: lot.shelfExpiryDate,
                supplierWarrantyUntil: lot.supplierWarrantyUntil,
              }
            )
          : null;

        return {
          id: lot.id,
          lotCode: lot.lotCode,
          warehouseId: lot.warehouseId,
          warehouseType: whType,
          productId: lot.productId,
          productName: product?.name ?? 'Unknown Product',
          businessUnitName: unit?.name ?? 'General',
          supplierName: supplier?.businessName ?? 'Direct Stock',
          receivedDate: lot.receivedDate,
          qtyRemaining,
          unitCost: hideCost ? 0 : minorToNumber(unitCostMinor),
          stockValue: hideCost ? 0 : minorToNumber(unitCostMinor * BigInt(Math.max(0, Math.round(qtyRemaining)))),
          supplierWarrantyUntil: lot.supplierWarrantyUntil,
          shelfExpiryDate: lot.shelfExpiryDate,
          severity: risk.severity,
          isAtRisk: risk.isAtRisk,
          supplierDaysRemaining: risk.supplierDaysRemaining,
          physicalDaysRemaining: risk.physicalDaysRemaining,
          ifSoldTodayClaimExpiresAt: saleSim?.claimExpiresAt ?? null,
          ifSoldTodayWarning: saleSim?.warningMessage ?? null,
        };
      })
      .sort((a, b) => SHELF_SEVERITY_RANK[a.severity] - SHELF_SEVERITY_RANK[b.severity]);

    const mappedClaims = claimRows.map((claim) => {
      const product = prodById.get(claim.productId);
      const unit = unitById.get(claim.businessUnitId);
      const lot = claim.lotId ? lotById.get(claim.lotId) : null;
      const claimClearings = clearingRows.filter(
        (entry) => entry.sourceEntityType === 'claim' && entry.sourceEntityId === claim.id
      );
      const supplierRmaStatus = resolveClaimRmaStatus(claim);

      return {
        id: claim.id,
        claimNumber: claim.claimNumber,
        claimDate: claim.claimDate,
        productName: product?.name ?? 'Product',
        businessUnitName: unit?.name ?? 'Division',
        lotCode: lot?.lotCode ?? null,
        qty: Number(claim.qtyBase),
        resolution: claim.resolution,
        approvedAmount: minorToNumber(claim.approvedAmountMinor),
        unitCost: hideCost ? 0 : minorToNumber(product?.purchaseCostMinor ?? 0n),
        eligibilityStatus: claim.warrantyStatusAtClaim,
        eligibilitySummary: claim.reason,
        supplierRmaStatus,
        interUnitClearings: claimClearings.map((entry) => ({
          fromUnitName: entry.fromUnitId ? (unitById.get(entry.fromUnitId)?.name ?? 'Division') : 'Shared Shop Till',
          toUnitName: entry.toUnitId ? (unitById.get(entry.toUnitId)?.name ?? 'Division') : 'Shared Shop Till',
          amount: minorToNumber(entry.amountMinor),
        })),
        reason: claim.reason,
      };
    });

    return {
      lots,
      claims: mappedClaims,
      totalClaims: claimAgg?.cnt ?? mappedClaims.length,
      filteredApprovedTotal: minorToNumber(BigInt(claimAgg?.approved ?? '0')),
    };
  });
}
