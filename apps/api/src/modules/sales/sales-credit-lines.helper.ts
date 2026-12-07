import { and, eq, inArray, ne } from 'drizzle-orm';
import type { JournalLineInput } from '@tallymatic/accounting-core';
import {
  claims,
  costLayerConsumptions,
  products,
  salesInvoiceLines,
  type TallymaticTx,
} from '@tallymatic/db';
import { DomainError } from '../../infra/errors.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

const QTY_SCALE = 10_000n;

function toScaledQty(qty: number | string): bigint {
  return BigInt(Math.round(Number(qty) * 10_000));
}

export interface PreparedCreditLine {
  origLineId: string;
  productId: string;
  productCode: string;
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
  unitCostMinor: bigint;
  isStockItem: boolean;
}

export async function prepareSalesCreditLinesTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    invoiceId: string;
    invoiceNumber: string;
    restockType: 'good_stock' | 'quarantine_claim';
    reqLines: Array<{ invoiceLineId?: string; productId: string; qty: number }>;
  }
): Promise<{
  prepared: PreparedCreditLine[];
  glLines: JournalLineInput[];
  creditByUnit: Map<string, bigint>;
  totalSubMinor: bigint;
  totalTaxMinor: bigint;
  totalCreditMinor: bigint;
}> {
  const [invLines, prodRows] = await Promise.all([
    tx
      .select()
      .from(salesInvoiceLines)
      .where(and(eq(salesInvoiceLines.invoiceId, params.invoiceId), eq(salesInvoiceLines.organizationId, params.organizationId)))
      .for('update'),
    tx.select().from(products),
  ]);
  const prodById = new Map(prodRows.map((p) => [p.id, p]));
  const lineById = new Map(invLines.map((l) => [l.id, l]));
  const aggregated = new Map<string, bigint>();

  for (const item of params.reqLines) {
    let target = item.invoiceLineId ? lineById.get(item.invoiceLineId) : undefined;

    if (!target) {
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
    tx
      .select({ lineId: claims.sourceInvoiceLineId, qtyBase: claims.qtyBase })
      .from(claims)
      .where(and(inArray(claims.sourceInvoiceLineId, targetIds), ne(claims.claimStatus, 'rejected'))),
    tx
      .select({ lineId: costLayerConsumptions.invoiceLineId, totalCostMinor: costLayerConsumptions.totalCostMinor })
      .from(costLayerConsumptions)
      .where(inArray(costLayerConsumptions.invoiceLineId, targetIds)),
  ]);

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

    const prevCreditedAmt = (orig.lineTotalMinor * priorCredited + origQtyScaled / 2n) / origQtyScaled;
    const prevTaxAmt = (orig.taxMinor * priorCredited + origQtyScaled / 2n) / origQtyScaled;
    const cumQty = priorCredited + reqQtyScaled;
    const cumCreditAmt = cumQty === origQtyScaled ? orig.lineTotalMinor : (orig.lineTotalMinor * cumQty + origQtyScaled / 2n) / origQtyScaled;
    const cumTaxAmt = cumQty === origQtyScaled ? orig.taxMinor : (orig.taxMinor * cumQty + origQtyScaled / 2n) / origQtyScaled;
    const lineCreditMinor = cumCreditAmt - prevCreditedAmt;
    const lineTaxMinor = cumTaxAmt - prevTaxAmt;

    if (lineCreditMinor <= 0n) {
      throw new DomainError('Computed credit note line amount must be strictly positive', 400, 'ZERO_CREDIT_LINE');
    }

    const lineNetMinor = lineCreditMinor - lineTaxMinor;

    totalCreditMinor += lineCreditMinor;
    totalTaxMinor += lineTaxMinor;
    totalSubMinor += lineNetMinor;
    creditByUnit.set(orig.businessUnitId, (creditByUnit.get(orig.businessUnitId) ?? 0n) + lineCreditMinor);

    glLines.push({
      accountCode: NOMINAL_CODES.SALES_RETURNS,
      description: `Sales return ${params.invoiceNumber}`,
      debitBaseMinor: lineNetMinor,
      creditBaseMinor: 0n,
      businessUnitId: orig.businessUnitId,
      productId: orig.productId,
    });

    if (lineTaxMinor > 0n) {
      glLines.push({
        accountCode: NOMINAL_CODES.GST_CONTROL,
        description: `GST reversal ${params.invoiceNumber}`,
        debitBaseMinor: lineTaxMinor,
        creditBaseMinor: 0n,
        businessUnitId: orig.businessUnitId,
      });
    }

    const prod = prodById.get(orig.productId);
    const isStockItem = prod?.productType === 'stock';
    let cogsRestoreMinor = 0n;
    let unitCostMinor = 0n;

    if (isStockItem) {
      const soldCostTotal = consumptionRows
        .filter((c) => c.lineId === lineId)
        .reduce((s, c) => s + c.totalCostMinor, 0n);

      if (soldCostTotal > 0n) {
        const prevCost = (soldCostTotal * priorCredited + origQtyScaled / 2n) / origQtyScaled;
        const cumCost = cumQty === origQtyScaled ? soldCostTotal : (soldCostTotal * cumQty + origQtyScaled / 2n) / origQtyScaled;

        cogsRestoreMinor = cumCost - prevCost;
      } else if (prod && prod.purchaseCostMinor > 0n) {
        cogsRestoreMinor = (prod.purchaseCostMinor * reqQtyScaled + QTY_SCALE / 2n) / QTY_SCALE;
      }

      if (cogsRestoreMinor > 0n) {
        unitCostMinor = (cogsRestoreMinor * QTY_SCALE + reqQtyScaled / 2n) / reqQtyScaled;
        const stockAcct = params.restockType === 'quarantine_claim' ? NOMINAL_CODES.QUARANTINE_STOCK : NOMINAL_CODES.STOCK;

        glLines.push(
          { accountCode: stockAcct, description: `Restock ${prod?.code ?? ''}`, debitBaseMinor: cogsRestoreMinor, creditBaseMinor: 0n, businessUnitId: orig.businessUnitId, productId: orig.productId },
          { accountCode: NOMINAL_CODES.COGS, description: `Reverse COGS ${prod?.code ?? ''}`, debitBaseMinor: 0n, creditBaseMinor: cogsRestoreMinor, businessUnitId: orig.businessUnitId, productId: orig.productId }
        );
      }
    }

    prepared.push({
      origLineId: orig.id,
      productId: orig.productId,
      productCode: prod?.code ?? 'ITEM',
      businessUnitId: orig.businessUnitId,
      warehouseId: orig.warehouseId,
      uomId: orig.uomId,
      unitPriceMinor: orig.unitPriceMinor,
      discountBps: orig.discountBps,
      taxBps: orig.taxBps,
      reqQtyScaled,
      nextCreditedQtyBase: (Number(cumQty) / 10_000).toFixed(4),
      lineCreditMinor,
      lineTaxMinor,
      cogsRestoreMinor,
      unitCostMinor,
      isStockItem,
    });
  }

  return { prepared, glLines, creditByUnit, totalSubMinor, totalTaxMinor, totalCreditMinor };
}
