import { and, eq, inArray } from 'drizzle-orm';
import { computeEffectiveSaleWarranty, type LayerConsumptionSplit } from '@tallymatic/accounting-core';
import { stockLots, type products, type TallymaticTx } from '@tallymatic/db';
import type { WarrantyCapPolicy } from '@tallymatic/shared';

export interface SplitWarrantySnapshot {
  claimExpiresAt: string | null;
  lotSupplierWarrantyUntil: string | null;
}

export async function computeSplitWarrantiesTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    invoiceDate: string;
    product: typeof products.$inferSelect;
    splits: LayerConsumptionSplit[];
    customerWarrantyDaysOverride?: number;
  }
): Promise<SplitWarrantySnapshot[]> {
  if (params.splits.length === 0) {
    return [];
  }

  const lotIds = [...new Set(params.splits.map((s) => s.lotId).filter((id): id is string => Boolean(id)))];
  const lots = lotIds.length > 0
    ? await tx.select().from(stockLots)
        .where(and(eq(stockLots.organizationId, params.organizationId), inArray(stockLots.id, lotIds)))
    : [];
  const lotById = new Map(lots.map((l) => [l.id, l]));
  const policy = {
    warrantyCapPolicy: params.product.warrantyCapPolicy as WarrantyCapPolicy,
    defaultCustomerWarrantyDays: params.product.defaultCustomerWarrantyDays,
    supplierWarrantyBufferDays: params.product.supplierWarrantyBufferDays,
  };

  return params.splits.map((sp) => {
    const lot = sp.lotId ? lotById.get(sp.lotId) : undefined;
    const w = computeEffectiveSaleWarranty(
      params.invoiceDate,
      policy,
      lot
        ? {
            lotId: lot.id,
            lotCode: lot.lotCode,
            receivedDate: lot.receivedDate,
            shelfExpiryDate: lot.shelfExpiryDate,
            supplierWarrantyUntil: lot.supplierWarrantyUntil,
          }
        : null,
      params.customerWarrantyDaysOverride
    );

    return {
      claimExpiresAt: w.claimExpiresAt,
      lotSupplierWarrantyUntil: lot?.supplierWarrantyUntil ?? null,
    };
  });
}
