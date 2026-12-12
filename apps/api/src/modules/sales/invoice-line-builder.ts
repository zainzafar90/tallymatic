import { and, eq } from 'drizzle-orm';
import { calculateDocumentLine, computeEffectiveSaleWarranty, defaultSalesDiscountBps, type JournalLineInput, type LayerConsumptionSplit } from '@tezaccount/accounting-core';
import { businessUnits, products, type TezAccountTx } from '@tezaccount/db';
import { minorStringToBigInt, mulQtyMinor, pctToBps, toMinor, type CreateCombinedInvoiceInput, type MinorUnits, type WarrantyCapPolicy } from '@tezaccount/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { resolvePriceOverridesTx } from '../inventory/price-lists-helpers.js';
import { stockCostByUnitTx } from '../purchases/receipt-lot-units.js';
import { buildInvoiceLineJournalLines } from './invoice-journal.js';
import { consumeInvoiceLineStockTx } from './invoice-line-stock.helper.js';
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
  soldProductCode: string;
  soldProductName: string;
  businessUnitId: string;
  uomId: string | null;
  lotId: string | null;
  serialNumber: string | null;
  qtyUom: number;
  qtyBase: number;
  unitPriceMinor: MinorUnits;
  catalogueUnitPriceMinor: MinorUnits;
  priceSource: 'catalog' | 'price_list' | 'manual';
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
  resolvedPriceListId: string | null;
  subtotalMinor: MinorUnits;
  discountMinor: MinorUnits;
  taxMinor: MinorUnits;
  totalMinor: MinorUnits;
  sliceTotals: Map<string, MinorUnits>;
  journalLines: JournalLineInput[];
  preparedLines: PreparedInvoiceLine[];
}

export function resolveLinePrice(
  line: Pick<InvoiceLineRequest, 'unitPriceMinor' | 'unitPriceMajor'>,
  fallbackPriceMinor: MinorUnits,
  hasTierRate: boolean
): { unitPriceMinor: MinorUnits; priceSource: 'catalog' | 'price_list' | 'manual' } {
  if (line.unitPriceMinor !== undefined) {
    return { unitPriceMinor: minorStringToBigInt(line.unitPriceMinor), priceSource: 'manual' };
  }

  if (line.unitPriceMajor !== undefined) {
    return { unitPriceMinor: toMinor(line.unitPriceMajor), priceSource: 'manual' };
  }

  if (fallbackPriceMinor >= 0n) {
    return { unitPriceMinor: fallbackPriceMinor, priceSource: hasTierRate ? 'price_list' : 'catalog' };
  }

  throw new DomainError('Invoice line requires unitPriceMinor or unitPriceMajor', 400, 'MISSING_PRICE');
}

export async function prepareInvoiceLinesTx(
  tx: TezAccountTx,
  params: {
    organizationId: string; invoiceNumber: string; invoiceDate: string; customerId: string; priceListId?: string | null;
    customerDiscountBps: number; warehouseId: string; allowArchivedProducts?: boolean; lines: InvoiceLineRequest[];
    expectedTotalMinor?: string;
  }
): Promise<PreparedInvoiceTotals> {
  const [validUnits, resolvedPricing] = await Promise.all([
    tx.select({ id: businessUnits.id }).from(businessUnits).where(eq(businessUnits.organizationId, params.organizationId)),
    resolvePriceOverridesTx(tx, {
      organizationId: params.organizationId, customerId: params.customerId,
      priceListId: params.priceListId, productIds: params.lines.map((l) => l.productId),
    }),
  ]);
  const priceOverrides = resolvedPricing.rates;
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

    const { unitPriceMinor, priceSource } = resolveLinePrice(reqLine, fallbackPrice, Boolean(tierRate));
    const consumeQtyBase = reqLine.qtyBase ?? reqLine.qty;
    const explicitDiscountMinor = reqLine.discountMinor !== undefined ? minorStringToBigInt(reqLine.discountMinor) : undefined;
    const suppressDiscounts = Boolean(tierRate?.overrideDiscounts && reqLine.discountPct === undefined && explicitDiscountMinor === undefined);
    const defaultDiscountBps = defaultSalesDiscountBps(params.customerDiscountBps, product.itemDiscountBps, tierRate?.overrideDiscounts);
    const pricing = calculateDocumentLine({
      qty: reqLine.qty, unitPriceMinor,
      itemDiscountBps: suppressDiscounts ? 0 : product.itemDiscountBps,
      customerDiscountBps: suppressDiscounts ? 0 : params.customerDiscountBps,
      explicitLineDiscountBps: reqLine.discountPct !== undefined ? pctToBps(reqLine.discountPct) : undefined,
      explicitDiscountMinor, taxRateBps: pctToBps(reqLine.taxRatePct ?? 0),
    });

    const { cogsMinor, splits, chosenLotId, chosenLot, alreadyRecordedConsumption } = await consumeInvoiceLineStockTx(tx, {
      organizationId: params.organizationId, warehouseId: params.warehouseId, invoiceDate: params.invoiceDate,
      product, consumeQtyBase, pinnedLotId: reqLine.lotId, serialNumber: reqLine.serialNumber, preConsumed: reqLine.preConsumed,
    });

    if ((chosenLot?.serialNumber && consumeQtyBase !== 1) || (reqLine.serialNumber && !chosenLot?.serialNumber)) {
      throw new DomainError('Sell a serialized unit on its own line', 400, 'INVALID_SERIAL_QUANTITY');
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
      stockCostByUnit: await stockCostByUnitTx(tx, splits, unitId),
    }));

    preparedLines.push({
      lineNo: index + 1, productId: product.id, businessUnitId: unitId,
      soldProductCode: product.code, soldProductName: product.name,
      uomId: reqLine.uomId ?? product.baseUomId ?? null, lotId: chosenLotId, serialNumber: chosenLot?.serialNumber ?? null,
      qtyUom: reqLine.qty, qtyBase: consumeQtyBase, unitPriceMinor, catalogueUnitPriceMinor: fallbackPrice, priceSource,
      discountBps: pricing.appliedDiscountBps, defaultDiscountBps, discountMinor: pricing.discountMinor,
      taxBps: pctToBps(reqLine.taxRatePct ?? 0), taxMinor: pricing.taxMinor,
      lineTotalMinor: pricing.netTotalMinor, claimExpiresAt: warranty.claimExpiresAt,
      lotSupplierWarrantyUntil: firstW?.lotSupplierWarrantyUntil ?? chosenLot?.supplierWarrantyUntil ?? null,
      splits, splitWarranties, alreadyRecordedConsumption,
    });
  }

  if (params.expectedTotalMinor !== undefined && minorStringToBigInt(params.expectedTotalMinor) !== totalMinor) {
    throw new StateConflictError('Invoice total changed. Review the updated prices before posting.', 'INVOICE_TOTAL_CHANGED');
  }

  return { resolvedPriceListId: resolvedPricing.priceListId, subtotalMinor, discountMinor, taxMinor, totalMinor, sliceTotals, journalLines, preparedLines };
}
