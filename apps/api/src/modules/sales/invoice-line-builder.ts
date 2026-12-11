import { and, eq } from 'drizzle-orm';
import { calculateDocumentLine, computeEffectiveSaleWarranty, type JournalLineInput, type LayerConsumptionSplit } from '@tezaccount/accounting-core';
import { businessUnits, products, stockLots, type TezAccountTx } from '@tezaccount/db';
import { minorStringToBigInt, mulQtyMinor, pctToBps, toMinor, type CreateCombinedInvoiceInput, type MinorUnits, type WarrantyCapPolicy } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { consumeInventoryTx } from '../inventory/lot-consumption.js';
import { lookupCustomerPriceOverridesTx } from '../inventory/price-lists-helpers.js';
import { buildInvoiceLineJournalLines } from './invoice-journal.js';
import { computeSplitWarrantiesTx, type SplitWarrantySnapshot } from './split-warranty.helper.js';

export interface PreConsumedStockLine {
  lotId: string | null;
  totalCostMinor: MinorUnits;
  consumptionIds?: string[];
  splits: LayerConsumptionSplit[];
}

export type InvoiceLineRequest = CreateCombinedInvoiceInput['lines'][number] & {
  uomId?: string;
  qtyBase?: number;
  packFactor?: number;
  packCataloguePriceMinor?: MinorUnits;
  discountMinor?: string;
  preConsumed?: PreConsumedStockLine;
};

export interface PreparedInvoiceLine {
  lineNo: number;
  productId: string;
  businessUnitId: string;
  uomId: string | null;
  lotId: string | null;
  qtyUom: number;
  qtyBase: number;
  unitPriceMinor: MinorUnits;
  catalogueUnitPriceMinor: MinorUnits;
  discountBps: number;
  defaultDiscountBps: number;
  discountMinor: MinorUnits;
  taxBps: number;
  taxMinor: MinorUnits;
  lineTotalMinor: MinorUnits;
  claimExpiresAt: string | null;
  lotSupplierWarrantyUntil: string | null;
  splits: LayerConsumptionSplit[];
  splitWarranties: SplitWarrantySnapshot[];
  alreadyRecordedConsumption: boolean;
}

export interface PreparedInvoiceTotals {
  subtotalMinor: MinorUnits;
  discountMinor: MinorUnits;
  taxMinor: MinorUnits;
  totalMinor: MinorUnits;
  sliceTotals: Map<string, MinorUnits>;
  journalLines: JournalLineInput[];
  preparedLines: PreparedInvoiceLine[];
}

function resolveLineUnitPriceMinor(line: InvoiceLineRequest, fallbackPriceMinor: MinorUnits): MinorUnits {
  if (line.unitPriceMinor !== undefined) {
    return minorStringToBigInt(line.unitPriceMinor);
  }

  if (line.unitPriceMajor !== undefined) {
    return toMinor(line.unitPriceMajor);
  }

  if (fallbackPriceMinor >= 0n) {
    return fallbackPriceMinor;
  }

  throw new DomainError('Invoice line requires unitPriceMinor or unitPriceMajor', 400, 'MISSING_PRICE');
}

export async function prepareInvoiceLinesTx(
  tx: TezAccountTx,
  params: {
    organizationId: string; invoiceNumber: string; invoiceDate: string; customerId: string;
    customerDiscountBps: number; warehouseId: string; allowArchivedProducts?: boolean; lines: InvoiceLineRequest[];
  }
): Promise<PreparedInvoiceTotals> {
  const [validUnits, priceOverrides] = await Promise.all([
    tx.select({ id: businessUnits.id }).from(businessUnits).where(eq(businessUnits.organizationId, params.organizationId)),
    lookupCustomerPriceOverridesTx(tx, params.organizationId, params.customerId),
  ]);
  const validUnitIds = new Set(validUnits.map((unit) => unit.id));

  let subtotalMinor = 0n;
  let discountMinor = 0n;
  let taxMinor = 0n;
  let totalMinor = 0n;
  const sliceTotals = new Map<string, MinorUnits>();
  const journalLines: JournalLineInput[] = [];
  const preparedLines: PreparedInvoiceLine[] = [];

  for (let index = 0; index < params.lines.length; index++) {
    const reqLine = params.lines[index];

    if (!reqLine) {
      continue;
    }

    const [product] = await tx.select().from(products)
      .where(and(eq(products.id, reqLine.productId), eq(products.organizationId, params.organizationId)));

    if (!product) {
      throw new NotFoundError(`Product not found: ${reqLine.productId}`);
    }

    if (!params.allowArchivedProducts && product.status !== 'active') {
      throw new DomainError(`Cannot sell archived product: ${product.name}`, 400, 'ARCHIVED_PRODUCT');
    }

    const unitId = reqLine.businessUnitId ?? product.defaultBusinessUnitId;

    if (!unitId || !validUnitIds.has(unitId)) {
      throw new NotFoundError(`Business unit not found for product ${product.name}`);
    }

    const tierRate = priceOverrides.get(product.id);
    const baseRate = tierRate ? tierRate.customPriceMinor : product.salePriceMinor;
    const scaledRate = reqLine.packFactor ? mulQtyMinor(reqLine.packFactor, baseRate) : baseRate;
    const fallbackPrice = !tierRate && reqLine.packCataloguePriceMinor !== undefined ? reqLine.packCataloguePriceMinor : scaledRate;

    const unitPriceMinor = resolveLineUnitPriceMinor(reqLine, fallbackPrice);
    const consumeQtyBase = reqLine.qtyBase ?? reqLine.qty;
    const explicitDiscountMinor = reqLine.discountMinor !== undefined ? minorStringToBigInt(reqLine.discountMinor) : undefined;
    const suppressDiscounts = Boolean(tierRate?.overrideDiscounts && reqLine.discountPct === undefined && explicitDiscountMinor === undefined);
    const nonOverrideDiscountBps = params.customerDiscountBps > 0 ? params.customerDiscountBps : product.itemDiscountBps;
    const defaultDiscountBps = tierRate?.overrideDiscounts ? 0 : nonOverrideDiscountBps;
    const pricing = calculateDocumentLine({
      qty: reqLine.qty, unitPriceMinor,
      itemDiscountBps: suppressDiscounts ? 0 : product.itemDiscountBps,
      customerDiscountBps: suppressDiscounts ? 0 : params.customerDiscountBps,
      explicitLineDiscountBps: reqLine.discountPct !== undefined ? pctToBps(reqLine.discountPct) : undefined,
      explicitDiscountMinor, taxRateBps: pctToBps(reqLine.taxRatePct ?? 0),
    });

    let cogsMinor = 0n;
    let splits: LayerConsumptionSplit[] = [];
    let chosenLotId: string | null = null;
    let chosenLot: typeof stockLots.$inferSelect | null = null;
    let alreadyRecordedConsumption = false;

    if (product.productType === 'service') {
      alreadyRecordedConsumption = true;
    } else if (reqLine.preConsumed) {
      const preQty = reqLine.preConsumed.splits.reduce((s, sp) => s + sp.qtyConsumed, 0);

      if (Math.abs(preQty - consumeQtyBase) > 0.0001) {
        throw new DomainError('Dispatched GDN quantity does not match invoiced line quantity', 400, 'GDN_QTY_MISMATCH');
      }

      cogsMinor = reqLine.preConsumed.totalCostMinor;
      splits = reqLine.preConsumed.splits;
      chosenLotId = reqLine.preConsumed.lotId;
      alreadyRecordedConsumption = true;

      if (chosenLotId) {
        const [lot] = await tx.select().from(stockLots)
          .where(and(eq(stockLots.id, chosenLotId), eq(stockLots.organizationId, params.organizationId))).limit(1);

        chosenLot = lot ?? null;
      }
    } else {
      const method = product.trackShelfExpiry || product.warrantyCapPolicy === 'capped_by_supplier' ? 'fefo' : 'fifo';
      const stockRes = await consumeInventoryTx(tx, {
        productId: product.id, warehouseId: params.warehouseId, qty: consumeQtyBase,
        method, pinnedLotId: reqLine.lotId, excludeExpiredAsOf: params.invoiceDate,
      });

      cogsMinor = stockRes.consumed.totalCostMinor;
      splits = stockRes.consumed.splits;
      chosenLotId = stockRes.chosenLotId;
      chosenLot = stockRes.chosenLot;
    }

    const splitWarranties = await computeSplitWarrantiesTx(tx, {
      organizationId: params.organizationId, invoiceDate: params.invoiceDate,
      product, splits, customerWarrantyDaysOverride: reqLine.customerWarrantyDaysOverride,
    });
    const firstW = splitWarranties[0];
    const warranty = firstW ?? computeEffectiveSaleWarranty(
      params.invoiceDate,
      { warrantyCapPolicy: product.warrantyCapPolicy as WarrantyCapPolicy, defaultCustomerWarrantyDays: product.defaultCustomerWarrantyDays, supplierWarrantyBufferDays: product.supplierWarrantyBufferDays },
      chosenLot ? { lotId: chosenLot.id, lotCode: chosenLot.lotCode, receivedDate: chosenLot.receivedDate, shelfExpiryDate: chosenLot.shelfExpiryDate, supplierWarrantyUntil: chosenLot.supplierWarrantyUntil } : null,
      reqLine.customerWarrantyDaysOverride
    );

    subtotalMinor += pricing.grossMinor;
    discountMinor += pricing.discountMinor;
    taxMinor += pricing.taxMinor;
    totalMinor += pricing.netTotalMinor;
    sliceTotals.set(unitId, (sliceTotals.get(unitId) ?? 0n) + pricing.netTotalMinor);

    journalLines.push(...buildInvoiceLineJournalLines({
      invoiceNumber: params.invoiceNumber, customerId: params.customerId, productId: product.id,
      productName: product.name, businessUnitId: unitId, netTotalMinor: pricing.netTotalMinor,
      taxableMinor: pricing.taxableMinor, taxMinor: pricing.taxMinor, cogsMinor,
    }));

    preparedLines.push({
      lineNo: index + 1, productId: product.id, businessUnitId: unitId,
      uomId: reqLine.uomId ?? product.baseUomId ?? null, lotId: chosenLotId,
      qtyUom: reqLine.qty, qtyBase: consumeQtyBase, unitPriceMinor, catalogueUnitPriceMinor: fallbackPrice,
      discountBps: pricing.appliedDiscountBps, defaultDiscountBps, discountMinor: pricing.discountMinor,
      taxBps: pctToBps(reqLine.taxRatePct ?? 0), taxMinor: pricing.taxMinor,
      lineTotalMinor: pricing.netTotalMinor, claimExpiresAt: warranty.claimExpiresAt,
      lotSupplierWarrantyUntil: firstW?.lotSupplierWarrantyUntil ?? chosenLot?.supplierWarrantyUntil ?? null,
      splits, splitWarranties, alreadyRecordedConsumption,
    });
  }

  return { subtotalMinor, discountMinor, taxMinor, totalMinor, sliceTotals, journalLines, preparedLines };
}
