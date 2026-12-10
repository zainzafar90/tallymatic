import { eq } from 'drizzle-orm';
import { addDaysIso, convertTxnToBaseMinor, type JournalLineInput } from '@tezaccount/accounting-core';
import {
  inventoryCostLayers,
  products,
  stockLots,
  type suppliers,
  type TezAccountTx,
} from '@tezaccount/db';
import {
  minorStringToBigInt,
  mulBps,
  mulQtyMinor,
  pctToBps,
  toMinor,
  type CreateSupplierBillInput,
} from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import type { ResolvedDocumentFx } from '../fx/fx-context.helper.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

export interface PreparedBillLotLine {
  productId: string;
  isStock: boolean;
  qty: number;
  unitCostMinor: bigint;
  lineSub: bigint;
  lotCode: string;
  mfgDate: string | null;
  shelfExpiryDate: string | null;
  supplierWarrantyUntil: string | null;
}

export function prepareSupplierBillLines(params: {
  billNumber: string;
  billDate: string;
  fx: ResolvedDocumentFx;
  supplier: typeof suppliers.$inferSelect;
  lines: CreateSupplierBillInput['lines'];
  prodById: Map<string, typeof products.$inferSelect>;
  fallbackUnitId: string;
}) {
  const unitTotalsTxn = new Map<string, bigint>();
  const unitTotalsBase = new Map<string, bigint>();
  const journalLines: JournalLineInput[] = [];
  let subtotalTxnMinor = 0n;
  let taxTxnMinor = 0n;
  let subtotalMinor = 0n;
  let taxMinor = 0n;

  const prepared: PreparedBillLotLine[] = params.lines.map((line, index) => {
    const product = params.prodById.get(line.productId);

    if (!product) {
      throw new NotFoundError(`Product ${line.productId} not found`);
    }

    const unitId = line.businessUnitId ?? product.defaultBusinessUnitId ?? params.fallbackUnitId;
    let unitCostTxnMinor = product.purchaseCostMinor;

    if (line.unitCostMinor !== undefined) {
      unitCostTxnMinor = minorStringToBigInt(line.unitCostMinor);
    } else if (line.unitCostMajor !== undefined) {
      unitCostTxnMinor = toMinor(line.unitCostMajor, params.fx.foreignDigits);
    } else if (params.fx.isForeign) {
      throw new DomainError(`Foreign-currency bill requires explicit unit cost for ${product.name}`, 400, 'MISSING_FOREIGN_COST');
    }

    if (unitCostTxnMinor <= 0n) {
      throw new DomainError(`Unit cost must be positive for ${product.name}`, 400, 'INVALID_UNIT_COST');
    }

    const lineSubTxn = mulQtyMinor(line.qty, unitCostTxnMinor);
    const lineTaxTxn = line.taxRatePct > 0 ? mulBps(lineSubTxn, pctToBps(line.taxRatePct)) : 0n;
    const lineSubBase = params.fx.isForeign
      ? convertTxnToBaseMinor(lineSubTxn, params.fx.rateStr, params.fx.foreignDigits, params.fx.baseDigits)
      : lineSubTxn;
    const lineTaxBase = params.fx.isForeign
      ? convertTxnToBaseMinor(lineTaxTxn, params.fx.rateStr, params.fx.foreignDigits, params.fx.baseDigits)
      : lineTaxTxn;
    const unitCostBase = params.fx.isForeign
      ? convertTxnToBaseMinor(unitCostTxnMinor, params.fx.rateStr, params.fx.foreignDigits, params.fx.baseDigits)
      : unitCostTxnMinor;
    const isStock = product.productType !== 'service';

    subtotalTxnMinor += lineSubTxn;
    taxTxnMinor += lineTaxTxn;
    subtotalMinor += lineSubBase;
    taxMinor += lineTaxBase;
    unitTotalsTxn.set(unitId, (unitTotalsTxn.get(unitId) ?? 0n) + lineSubTxn + lineTaxTxn);
    unitTotalsBase.set(unitId, (unitTotalsBase.get(unitId) ?? 0n) + lineSubBase + lineTaxBase);
    journalLines.push({
      accountCode: isStock ? NOMINAL_CODES.STOCK : NOMINAL_CODES.SUPPLIES_EXPENSE,
      description: `${params.billNumber} ${product.name}`,
      currencyCode: params.fx.baseCurrency,
      debitBaseMinor: lineSubBase,
      creditBaseMinor: 0n,
      businessUnitId: unitId,
      productId: product.id,
    });

    if (lineTaxBase > 0n) {
      journalLines.push({
        accountCode: NOMINAL_CODES.GST_CONTROL,
        description: `${params.billNumber} Input Tax`,
        currencyCode: params.fx.baseCurrency,
        debitBaseMinor: lineTaxBase,
        creditBaseMinor: 0n,
        businessUnitId: unitId,
        productId: product.id,
      });
    }

    const supDays =
      line.supplierWarrantyDays ?? product.defaultSupplierWarrantyDays ?? params.supplier.defaultSupplierWarrantyDays;

    return {
      productId: product.id,
      isStock,
      qty: line.qty,
      unitCostMinor: unitCostBase,
      lineSub: lineSubBase,
      lotCode: line.lotCode ?? `${params.billNumber}-L${index + 1}`,
      mfgDate: line.mfgDate ?? null,
      shelfExpiryDate:
        line.shelfExpiryDate ??
        (product.defaultShelfLifeDays ? addDaysIso(params.billDate, product.defaultShelfLifeDays) : null),
      supplierWarrantyUntil:
        line.supplierWarrantyUntil ??
        (supDays !== null && supDays !== undefined ? addDaysIso(params.billDate, supDays) : null),
    };
  });

  return { prepared, unitTotalsTxn, unitTotalsBase, journalLines, subtotalTxnMinor, taxTxnMinor, subtotalMinor, taxMinor };
}

export function appendCreditorJournalLines(params: {
  billNumber: string;
  supplierId: string;
  fx: ResolvedDocumentFx;
  unitTotalsTxn: Map<string, bigint>;
  unitTotalsBase: Map<string, bigint>;
  journalLines: JournalLineInput[];
}): void {
  for (const [unitId, amountBaseMinor] of params.unitTotalsBase) {
    const amountTxnMinor = params.unitTotalsTxn.get(unitId) ?? amountBaseMinor;

    params.journalLines.push({
      accountCode: NOMINAL_CODES.TRADE_CREDITORS,
      description: `${params.billNumber} payable`,
      currencyCode: params.fx.currencyCode,
      exchangeRate: params.fx.rateStr,
      debitTxnMinor: 0n,
      creditTxnMinor: amountTxnMinor,
      debitBaseMinor: 0n,
      creditBaseMinor: amountBaseMinor,
      businessUnitId: unitId,
      partyType: 'supplier',
      partyId: params.supplierId,
    });
  }
}

export async function createDualClockLotsAndLayersTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    warehouseId: string;
    supplierId: string;
    billId: string;
    billDate: string;
    lines: PreparedBillLotLine[];
  }
): Promise<void> {
  for (const item of params.lines) {
    if (!item.isStock) {
      continue;
    }

    const [lot] = await tx
      .insert(stockLots)
      .values({
        organizationId: params.organizationId,
        productId: item.productId,
        warehouseId: params.warehouseId,
        supplierId: params.supplierId,
        lotCode: item.lotCode,
        receivedDate: params.billDate,
        mfgDate: item.mfgDate,
        shelfExpiryDate: item.shelfExpiryDate,
        supplierWarrantyUntil: item.supplierWarrantyUntil,
        sourceDocType: 'VI',
        sourceDocId: params.billId,
        qtyReceivedBase: item.qty.toFixed(4),
        qtyRemainingBase: item.qty.toFixed(4),
      })
      .returning();

    if (!lot) {
      throw new DomainError('Failed to create dual-clock stock lot', 500, 'LOT_INSERT_FAILED');
    }

    await tx.insert(inventoryCostLayers).values({
      organizationId: params.organizationId,
      productId: item.productId,
      warehouseId: params.warehouseId,
      lotId: lot.id,
      layerDate: params.billDate,
      sourceType: 'VI',
      sourceId: params.billId,
      qtyInBase: item.qty.toFixed(4),
      qtyRemainingBase: item.qty.toFixed(4),
      unitCostMinor: item.unitCostMinor,
      landedCostPerUnitMinor: 0n,
      remainingCostMinor: item.lineSub,
    });
    await tx.update(products).set({ purchaseCostMinor: item.unitCostMinor }).where(eq(products.id, item.productId));
  }
}
