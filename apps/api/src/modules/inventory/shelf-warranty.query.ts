import { desc, gt } from 'drizzle-orm';
import {
  classifyShelfDeadline,
  computeEffectiveSaleWarranty,
  type ShelfAlertSeverity,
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

const SEVERITY_RANK: Record<ShelfAlertSeverity, number> = {
  expired: 0,
  critical_7d: 1,
  warning_15d: 2,
  watch_30d: 3,
  healthy: 4,
};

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
  todayIso: string
) {
  return withTenantTx(db, organizationId, async (tx) => {
    const lotRows = await tx.select().from(stockLots).where(gt(stockLots.qtyRemainingBase, '0'));
    const prodRows = await tx.select().from(products);
    const unitRows = await tx.select().from(businessUnits);
    const supRows = await tx.select().from(suppliers);
    const layerRows = await tx.select().from(inventoryCostLayers);
    const claimRows = await tx.select().from(claims).orderBy(desc(claims.createdAt));
    const clearingRows = await tx.select().from(interUnitClearingEntries);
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
        const supClock = classifyShelfDeadline(todayIso, lot.supplierWarrantyUntil);
        const physClock = classifyShelfDeadline(todayIso, lot.shelfExpiryDate);
        const severity =
          SEVERITY_RANK[supClock.severity] <= SEVERITY_RANK[physClock.severity]
            ? supClock.severity
            : physClock.severity;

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
          warehouseType: whById.get(lot.warehouseId)?.warehouseType ?? 'standard',
          productId: lot.productId,
          productName: product?.name ?? 'Unknown Product',
          businessUnitName: unit?.name ?? 'General',
          supplierName: supplier?.businessName ?? 'Direct Stock',
          receivedDate: lot.receivedDate,
          qtyRemaining,
          unitCost: minorToNumber(unitCostMinor),
          stockValue: minorToNumber(unitCostMinor * BigInt(Math.max(0, Math.round(qtyRemaining)))),
          supplierWarrantyUntil: lot.supplierWarrantyUntil,
          shelfExpiryDate: lot.shelfExpiryDate,
          severity,
          supplierDaysRemaining: supClock.daysRemaining,
          physicalDaysRemaining: physClock.daysRemaining,
          ifSoldTodayClaimExpiresAt: saleSim?.claimExpiresAt ?? null,
          ifSoldTodayWarning: saleSim?.warningMessage ?? null,
        };
      })
      .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);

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
        unitCost: minorToNumber(product?.purchaseCostMinor ?? 0n),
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

    return { lots, claims: mappedClaims };
  });
}
