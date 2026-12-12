import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { prorateReturnMinor, type JournalLineInput } from '@tezaccount/accounting-core';
import {
  claims,
  costLayerConsumptions,
  inventoryCostLayers,
  products,
  salesInvoiceLines,
  stockLots,
  type TezAccountTx,
} from '@tezaccount/db';
import { DomainError } from '../../infra/errors.js';
import { orderLineConsumptions } from '../inventory/consumption-order.helper.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { buildRestockBuckets, toScaledQty, type CreditRestockBucket } from './sales-credit-restock.helper.js';

export type { CreditRestockBucket };

export interface PreparedCreditLine {
  origLineId: string;
  serialNumber: string | null;
  priorQtyScaled: bigint;
  productId: string;
  productCode: string;
  soldProductCode: string | null;
  soldProductName: string | null;
  businessUnitId: string;
  warehouseId: string | null;
  uomId: string | null;
  unitPriceMinor: bigint;
  discountBps: number;
  taxBps: number;
  reqQtyScaled: bigint;
  nextCreditedQtyBase: string;
  lineCreditMinor: bigint;
  lineTaxMinor: bigint;
  cogsRestoreMinor: bigint;
  isStockItem: boolean;
  restockBuckets: CreditRestockBucket[];
}

export async function prepareSalesCreditLinesTx(
  tx: TezAccountTx,
  params: {
    organizationId: string; invoiceId: string; invoiceNumber: string;
    restockType: 'good_stock' | 'quarantine_claim';
    reqLines: Array<{ invoiceLineId?: string; productId: string; qty: number }>;
  }
) {
  const [invLines, prodRows] = await Promise.all([
    tx.select().from(salesInvoiceLines)
      .where(and(eq(salesInvoiceLines.invoiceId, params.invoiceId), eq(salesInvoiceLines.organizationId, params.organizationId)))
      .for('update'),
    tx.select().from(products)
      .where(and(eq(products.organizationId, params.organizationId), inArray(products.id, params.reqLines.map(item => item.productId)))),
  ]);
  const prodById = new Map(prodRows.map((p) => [p.id, p]));
  const lineById = new Map(invLines.map((l) => [l.id, l]));
  const aggregated = new Map<string, bigint>();

  for (const item of params.reqLines) {
    let target = item.invoiceLineId ? lineById.get(item.invoiceLineId) : undefined;

    if (!item.invoiceLineId) {
      const matches = invLines.filter((l) => l.productId === item.productId);

      if (matches.length > 1) {
        throw new DomainError('Multiple invoice lines match product; pass explicit invoiceLineId', 400, 'AMBIGUOUS_INVOICE_LINE');
      }

      target = matches[0];
    }

    if (!target || target.productId !== item.productId) {
      throw new DomainError('Returned product does not belong to target invoice line', 400, 'PRODUCT_NOT_ON_INVOICE');
    }

    aggregated.set(target.id, (aggregated.get(target.id) ?? 0n) + toScaledQty(item.qty));
  }

  const targetIds = [...aggregated.keys()];
  const [claimRows, consumptionRows] = await Promise.all([
    tx.select({ lineId: claims.sourceInvoiceLineId, qtyBase: claims.qtyBase }).from(claims)
      .where(and(inArray(claims.sourceInvoiceLineId, targetIds), ne(claims.claimStatus, 'rejected'))),
    tx.select().from(costLayerConsumptions)
      .where(inArray(costLayerConsumptions.invoiceLineId, targetIds))
      .orderBy(asc(costLayerConsumptions.allocationSeq), asc(costLayerConsumptions.createdAt), asc(costLayerConsumptions.id)),
  ]);
  const layerIds = [...new Set(consumptionRows.map((c) => c.costLayerId))];
  const layerRows = layerIds.length > 0
    ? await tx.select({
        id: inventoryCostLayers.id,
        lotId: inventoryCostLayers.lotId,
        layerDate: inventoryCostLayers.layerDate,
        createdAt: inventoryCostLayers.createdAt,
      }).from(inventoryCostLayers).where(inArray(inventoryCostLayers.id, layerIds))
    : [];
  const layerById = new Map(layerRows.map((l) => [l.id, l]));
  const layerLotById = new Map(layerRows.map((l) => [l.id, l.lotId]));
  const allLotIds = [...new Set([...invLines.map((l) => l.lotId), ...layerRows.map((l) => l.lotId)].filter((id): id is string => Boolean(id)))];
  const lotRows = allLotIds.length > 0
    ? await tx.select().from(stockLots).where(and(eq(stockLots.organizationId, params.organizationId), inArray(stockLots.id, allLotIds)))
    : [];
  const lotById = new Map(lotRows.map((l) => [l.id, l]));

  const prepared: PreparedCreditLine[] = [];
  const glLines: JournalLineInput[] = [];
  const creditByUnit = new Map<string, bigint>();
  let totalSubMinor = 0n;
  let totalTaxMinor = 0n;
  let totalCreditMinor = 0n;

  for (const [lineId, reqQtyScaled] of aggregated.entries()) {
    const orig = lineById.get(lineId);

    if (!orig) {
      continue;
    }

    const origQtyScaled = toScaledQty(orig.qtyBase);
    const priorCredited = toScaledQty(orig.creditedQtyBase);
    const priorClaimed = claimRows.filter((c) => c.lineId === lineId).reduce((s, c) => s + toScaledQty(c.qtyBase), 0n);

    if (reqQtyScaled <= 0n || priorCredited + priorClaimed + reqQtyScaled > origQtyScaled) {
      throw new DomainError('Return quantity exceeds remaining returnable quantity on invoice line', 400, 'EXCESS_RETURN_QTY');
    }

    const cumQty = priorCredited + reqQtyScaled;
    const lineCreditMinor = prorateReturnMinor(orig.lineTotalMinor, origQtyScaled, reqQtyScaled, priorCredited + priorClaimed);
    const lineTaxMinor = prorateReturnMinor(orig.taxMinor, origQtyScaled, reqQtyScaled, priorCredited + priorClaimed);

    if (lineCreditMinor <= 0n) {
      throw new DomainError('Computed credit note line amount must be strictly positive', 400, 'ZERO_CREDIT_LINE');
    }

    const lineNetMinor = lineCreditMinor - lineTaxMinor;

    totalCreditMinor += lineCreditMinor;
    totalTaxMinor += lineTaxMinor;
    totalSubMinor += lineNetMinor;
    creditByUnit.set(orig.businessUnitId, (creditByUnit.get(orig.businessUnitId) ?? 0n) + lineCreditMinor);

    glLines.push({ accountCode: NOMINAL_CODES.SALES_RETURNS, description: `Sales return ${params.invoiceNumber}`, debitBaseMinor: lineNetMinor, creditBaseMinor: 0n, businessUnitId: orig.businessUnitId, productId: orig.productId });

    if (lineTaxMinor > 0n) {
      glLines.push({ accountCode: NOMINAL_CODES.GST_CONTROL, description: `GST reversal ${params.invoiceNumber}`, debitBaseMinor: lineTaxMinor, creditBaseMinor: 0n, businessUnitId: orig.businessUnitId });
    }

    const prod = prodById.get(orig.productId);
    const isStockItem = prod !== undefined && prod.productType !== 'service';
    let restockBuckets: CreditRestockBucket[] = [];
    let cogsRestoreMinor = 0n;

    if (isStockItem) {
      const isFefo = prod.trackShelfExpiry || prod.warrantyCapPolicy === 'capped_by_supplier';
      const orderedLineCons = orderLineConsumptions(
        consumptionRows.filter((c) => c.invoiceLineId === lineId),
        layerById,
        lotById,
        isFefo
      );
      const built = buildRestockBuckets({
        lineCons: orderedLineCons,
        layerLotById, lotById, orig, prodPurchaseCostMinor: prod.purchaseCostMinor,
        skipScaled: priorCredited + priorClaimed, needScaled: reqQtyScaled,
      });

      restockBuckets = built.restockBuckets;
      cogsRestoreMinor = built.cogsRestoreMinor;

      if (cogsRestoreMinor > 0n) {
        const stockAcct = params.restockType === 'quarantine_claim' ? NOMINAL_CODES.QUARANTINE_STOCK : NOMINAL_CODES.STOCK;

        glLines.push(
          { accountCode: stockAcct, description: `Restock ${prod.code}`, debitBaseMinor: cogsRestoreMinor, creditBaseMinor: 0n, businessUnitId: orig.businessUnitId, productId: orig.productId },
          { accountCode: NOMINAL_CODES.COGS, description: `Reverse COGS ${prod.code}`, debitBaseMinor: 0n, creditBaseMinor: cogsRestoreMinor, businessUnitId: orig.businessUnitId, productId: orig.productId }
        );
      }
    }

    prepared.push({
      serialNumber: orig.serialNumber, priorQtyScaled: priorCredited + priorClaimed,
      origLineId: orig.id, productId: orig.productId, productCode: prod?.code ?? 'ITEM',
      soldProductCode: orig.soldProductCode, soldProductName: orig.soldProductName,
      businessUnitId: orig.businessUnitId, warehouseId: orig.warehouseId, uomId: orig.uomId,
      unitPriceMinor: orig.unitPriceMinor, discountBps: orig.discountBps, taxBps: orig.taxBps,
      reqQtyScaled, nextCreditedQtyBase: (Number(cumQty) / 10_000).toFixed(4),
      lineCreditMinor, lineTaxMinor, cogsRestoreMinor, isStockItem, restockBuckets,
    });
  }

  return { prepared, glLines, creditByUnit, totalSubMinor, totalTaxMinor, totalCreditMinor };
}
