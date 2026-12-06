import { eq } from 'drizzle-orm';
import { addDaysIso, type JournalLineInput } from '@tallymatic/accounting-core';
import {
  inventoryCostLayers,
  products,
  stockLots,
  type suppliers,
  type TallymaticTx,
} from '@tallymatic/db';
import {
  minorStringToBigInt,
  mulBps,
  mulQtyMinor,
  pctToBps,
  toMinor,
  type CreateSupplierBillInput,
} from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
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
  supplier: typeof suppliers.$inferSelect;
  lines: CreateSupplierBillInput['lines'];
  prodById: Map<string, typeof products.$inferSelect>;
  fallbackUnitId: string;
}) {
  const unitTotals = new Map<string, bigint>();
  const journalLines: JournalLineInput[] = [];
  let subtotalMinor = 0n;
  let taxMinor = 0n;

  const prepared: PreparedBillLotLine[] = params.lines.map((line, index) => {
    const product = params.prodById.get(line.productId);

    if (!product) {
      throw new NotFoundError(`Product ${line.productId} not found`);
    }

    const unitId = line.businessUnitId ?? product.defaultBusinessUnitId ?? params.fallbackUnitId;
    let unitCostMinor = product.purchaseCostMinor;

    if (line.unitCostMinor !== undefined) {
      unitCostMinor = minorStringToBigInt(line.unitCostMinor);
    } else if (line.unitCostMajor !== undefined) {
      unitCostMinor = toMinor(line.unitCostMajor);
    }

    if (unitCostMinor <= 0n) {
      throw new DomainError(`Unit cost must be positive for ${product.name}`, 400, 'INVALID_UNIT_COST');
    }

    const lineSub = mulQtyMinor(line.qty, unitCostMinor);
    const lineTax = line.taxRatePct > 0 ? mulBps(lineSub, pctToBps(line.taxRatePct)) : 0n;

    const isStock = product.productType !== 'service';

    subtotalMinor += lineSub;
    taxMinor += lineTax;
    unitTotals.set(unitId, (unitTotals.get(unitId) ?? 0n) + lineSub + lineTax);
    journalLines.push({
      accountCode: isStock ? NOMINAL_CODES.STOCK : NOMINAL_CODES.SUPPLIES_EXPENSE,
      description: `${params.billNumber} ${product.name}`,
      debitBaseMinor: lineSub,
      creditBaseMinor: 0n,
      businessUnitId: unitId,
      productId: product.id,
    });

    if (lineTax > 0n) {
      journalLines.push({
        accountCode: NOMINAL_CODES.GST_CONTROL,
        description: `${params.billNumber} Input Tax`,
        debitBaseMinor: lineTax,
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
      unitCostMinor,
      lineSub,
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

  return { prepared, unitTotals, journalLines, subtotalMinor, taxMinor };
}

export function appendCreditorJournalLines(params: {
  billNumber: string;
  supplierId: string;
  unitTotals: Map<string, bigint>;
  journalLines: JournalLineInput[];
}): void {
  for (const [unitId, amountMinor] of params.unitTotals) {
    params.journalLines.push({
      accountCode: NOMINAL_CODES.TRADE_CREDITORS,
      description: `${params.billNumber} payable`,
      debitBaseMinor: 0n,
      creditBaseMinor: amountMinor,
      businessUnitId: unitId,
      partyType: 'supplier',
      partyId: params.supplierId,
    });
  }
}

export async function createDualClockLotsAndLayersTx(
  tx: TallymaticTx,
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
