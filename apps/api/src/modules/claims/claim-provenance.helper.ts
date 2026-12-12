import { asc, eq, inArray } from 'drizzle-orm';
import {
  costLayerConsumptions,
  inventoryCostLayers,
  stockLots,
  type products,
  type salesInvoiceLines,
  type TezAccountTx,
} from '@tezaccount/db';
import { toMinor, type MinorUnits } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { returnCostsTx } from '../inventory/return-cost.js';
import { orderLineConsumptions } from '../inventory/consumption-order.helper.js';
import { isStockSale } from '../sales/return-limits.js';

export interface ClaimedStockProvenance {
  isStockItem: boolean;
  coveredLotId: string | null;
  coveredSupplierId: string | null;
  carryingCostMinor: MinorUnits;
  claimExpiresAt: string | null;
  lotSupplierWarrantyUntil: string | null;
}

export async function resolveClaimedStockProvenanceTx(
  tx: TezAccountTx,
  params: {
    line: typeof salesInvoiceLines.$inferSelect;
    product: typeof products.$inferSelect;
    claimDate: string;
    skipScaled: bigint;
    needScaled: bigint;
  }
): Promise<ClaimedStockProvenance> {
  const issues = await tx
    .select({
      id: costLayerConsumptions.id,
      costLayerId: costLayerConsumptions.costLayerId,
      allocationSeq: costLayerConsumptions.allocationSeq,
      warrantySnapshotCaptured: costLayerConsumptions.warrantySnapshotCaptured,
      claimExpiresAt: costLayerConsumptions.claimExpiresAt,
      lotSupplierWarrantyUntil: costLayerConsumptions.lotSupplierWarrantyUntil,
      qtyConsumedBase: costLayerConsumptions.qtyConsumedBase,
      totalCostMinor: costLayerConsumptions.totalCostMinor,
      createdAt: costLayerConsumptions.createdAt,
    })
    .from(costLayerConsumptions)
    .where(eq(costLayerConsumptions.invoiceLineId, params.line.id))
    .orderBy(asc(costLayerConsumptions.allocationSeq), asc(costLayerConsumptions.createdAt), asc(costLayerConsumptions.id));

  if (!isStockSale(params.line, issues)) {
    return {
      isStockItem: false, coveredLotId: null, coveredSupplierId: null, carryingCostMinor: 0n,
      claimExpiresAt: params.line.claimExpiresAt, lotSupplierWarrantyUntil: null,
    };
  }

  const layerIds = [...new Set(issues.map((c) => c.costLayerId))];
  const layerRows = layerIds.length > 0
    ? await tx.select({
        id: inventoryCostLayers.id,
        lotId: inventoryCostLayers.lotId,
        layerDate: inventoryCostLayers.layerDate,
        createdAt: inventoryCostLayers.createdAt,
      }).from(inventoryCostLayers).where(inArray(inventoryCostLayers.id, layerIds))
        .orderBy(asc(inventoryCostLayers.id)).for('no key update')
    : [];
  const lineConsumptions = await returnCostsTx(tx, issues, params.claimDate);
  const layerById = new Map(layerRows.map((l) => [l.id, l]));

  const lotIds = [...new Set([params.line.lotId, ...layerRows.map((l) => l.lotId)].filter((id): id is string => Boolean(id)))];
  const lotRows = lotIds.length > 0
    ? await tx.select().from(stockLots).where(inArray(stockLots.id, lotIds))
    : [];
  const lotById = new Map(lotRows.map((l) => [l.id, l]));

  const isFefo = params.product.trackShelfExpiry || params.product.warrantyCapPolicy === 'capped_by_supplier';
  const orderedConsumptions = orderLineConsumptions(lineConsumptions, layerById, lotById, isFefo);

  let skipScaled = params.skipScaled;
  let needScaled = params.needScaled;
  let exactCostMinor = 0n;
  const coveredSuppliers = new Set<string>();
  const coveredTerms = new Set<string>();
  let coveredLotId: string | null = null;
  let resolvedClaimExpiresAt: string | null | undefined;
  let resolvedSupplierWarrantyUntil: string | null | undefined;

  for (const c of orderedConsumptions) {
    if (needScaled <= 0n) {
      break;
    }

    const cScaled = toMinor(c.qtyConsumedBase, 4);

    if (cScaled <= 0n || skipScaled >= cScaled) {
      skipScaled -= cScaled;
      continue;
    }

    const avail = cScaled - skipScaled;
    const take = needScaled < avail ? needScaled : avail;
    const startCost = skipScaled === 0n ? 0n : (c.totalCostMinor * skipScaled + cScaled / 2n) / cScaled;
    const endScaled = skipScaled + take;
    const endCost = endScaled === cScaled ? c.totalCostMinor : (c.totalCostMinor * endScaled + cScaled / 2n) / cScaled;

    skipScaled = 0n;
    needScaled -= take;
    exactCostMinor += endCost - startCost;

    const lid = layerById.get(c.costLayerId)?.lotId ?? null;
    const lot = lid ? lotById.get(lid) : undefined;

    coveredLotId = coveredLotId ?? lid;

    if (lot?.supplierId) {
      coveredSuppliers.add(lot.supplierId);
    }

    /* Use immutable sale-time split warranty snapshot */
    const hasSnapshot = c.warrantySnapshotCaptured || c.claimExpiresAt !== null || c.lotSupplierWarrantyUntil !== null;
    const splitClaimExp = hasSnapshot ? c.claimExpiresAt : params.line.claimExpiresAt;
    const fallbackSupWarr = lot ? lot.supplierWarrantyUntil : params.line.lotSupplierWarrantyUntil;
    const splitSupWarr = hasSnapshot ? c.lotSupplierWarrantyUntil : fallbackSupWarr;

    if (resolvedClaimExpiresAt === undefined) {
      resolvedClaimExpiresAt = splitClaimExp;
      resolvedSupplierWarrantyUntil = splitSupWarr;
    }

    coveredTerms.add(`${splitClaimExp ?? 'NONE'}|${splitSupWarr ?? 'NONE'}`);
  }

  if (coveredSuppliers.size > 1 || coveredTerms.size > 1) {
    throw new DomainError(
      'Claim spans multiple stock lots with different suppliers or warranties; file separate claims per lot quantity',
      400,
      'MULTI_SUPPLIER_SPLIT_CLAIM'
    );
  }

  const effectiveLotId = coveredLotId ?? params.line.lotId;
  const effectiveLot = effectiveLotId ? lotById.get(effectiveLotId) : undefined;
  const coveredSupplierId = [...coveredSuppliers][0] ?? effectiveLot?.supplierId ?? params.product.preferredSupplierId ?? null;

  return {
    isStockItem: true, coveredLotId: effectiveLotId,
    coveredSupplierId,
    carryingCostMinor: exactCostMinor,
    claimExpiresAt: resolvedClaimExpiresAt !== undefined ? resolvedClaimExpiresAt : params.line.claimExpiresAt,
    lotSupplierWarrantyUntil: resolvedSupplierWarrantyUntil !== undefined ? resolvedSupplierWarrantyUntil : params.line.lotSupplierWarrantyUntil,
  };
}
