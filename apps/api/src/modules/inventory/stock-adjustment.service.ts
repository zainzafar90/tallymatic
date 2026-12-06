import { eq } from 'drizzle-orm';
import { addDaysIso } from '@tallymatic/accounting-core';
import {
  auditLogs,
  costLayerConsumptions,
  inventoryCostLayers,
  products,
  stockLots,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber, toMinor, type StockAdjustmentInput } from '@tallymatic/shared';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { consumeInventoryTx } from './lot-consumption.js';

export interface StockAdjustmentCommand extends StockAdjustmentInput {
  organizationId: string;
}

export async function recordStockAdjustment(db: TallymaticDb, input: StockAdjustmentCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
    const [product] = await tx.select().from(products).where(eq(products.id, input.productId));
    if (!product) throw new Error(`Product not found: ${input.productId}`);

    const unitId = product.defaultBusinessUnitId ?? undefined;

    if (input.direction === 'in') {
      const voucherNo = await nextDocumentNumberTx(tx, input.organizationId, defaults.branchId, 'ADI');
      const unitCostMinor =
        input.unitCostMajor !== undefined ? toMinor(input.unitCostMajor) : product.purchaseCostMinor;
      const totalCostMinor = unitCostMinor * BigInt(Math.round(input.qty));
      const warrantyDays = input.supplierWarrantyDays ?? product.defaultSupplierWarrantyDays;

      const [lot] = await tx
        .insert(stockLots)
        .values({
          organizationId: input.organizationId, productId: product.id, warehouseId: defaults.mainWarehouseId,
          supplierId: product.preferredSupplierId, lotCode: input.lotCode ?? `ADI-${voucherNo}`,
          receivedDate: input.date, shelfExpiryDate: input.shelfExpiryDate ?? null,
          supplierWarrantyUntil: warrantyDays != null ? addDaysIso(input.date, warrantyDays) : null,
          sourceDocType: 'ADI', qtyReceivedBase: String(input.qty), qtyRemainingBase: String(input.qty),
        })
        .returning();

      const journal = await postJournalInTx(tx, {
        organizationId: input.organizationId, branchId: defaults.branchId,
        voucherType: 'ADI', voucherNo, entryDate: input.date,
        reference: input.reference ?? voucherNo, memo: `Stock Adjustment In: ${product.name}`,
        lines: [
          { accountCode: '230101', description: `${voucherNo} ${product.name}`, debitBaseMinor: totalCostMinor, creditBaseMinor: 0n, businessUnitId: unitId, productId: product.id },
          { accountCode: input.offsetAccountCode, description: `${voucherNo} offset`, debitBaseMinor: 0n, creditBaseMinor: totalCostMinor, businessUnitId: unitId, productId: product.id },
        ],
      });

      await tx.insert(inventoryCostLayers).values({
        organizationId: input.organizationId, productId: product.id, warehouseId: defaults.mainWarehouseId,
        lotId: lot!.id, layerDate: input.date, sourceType: 'ADI', sourceId: journal.id,
        qtyInBase: String(input.qty), qtyRemainingBase: String(input.qty), unitCostMinor,
      });

      await tx.insert(auditLogs).values({
        organizationId: input.organizationId, eventType: 'post', entityType: 'stock_adjustment',
        entityId: journal.id, diffJson: { voucherNo, direction: 'in', qty: input.qty, totalCost: minorToNumber(totalCostMinor) },
      });

      return { voucherNo, totalCost: minorToNumber(totalCostMinor), splitCount: 1 };
    }

    const voucherNo = await nextDocumentNumberTx(tx, input.organizationId, defaults.branchId, 'ADO');
    const { consumed } = await consumeInventoryTx(tx, {
      productId: product.id, warehouseId: defaults.mainWarehouseId, qty: input.qty, method: 'fifo',
    });

    const journal = await postJournalInTx(tx, {
      organizationId: input.organizationId, branchId: defaults.branchId,
      voucherType: 'ADO', voucherNo, entryDate: input.date,
      reference: input.reference ?? voucherNo, memo: `Stock Adjustment Out: ${product.name}`,
      lines: consumed.splits.flatMap((split) => [
        { accountCode: input.offsetAccountCode, description: `${voucherNo} FIFO layer`, debitBaseMinor: split.totalCostMinor, creditBaseMinor: 0n, businessUnitId: unitId, productId: product.id },
        { accountCode: '230101', description: `${voucherNo} FIFO layer`, debitBaseMinor: 0n, creditBaseMinor: split.totalCostMinor, businessUnitId: unitId, productId: product.id },
      ]),
    });

    await tx.insert(costLayerConsumptions).values(
      consumed.splits.map((split) => ({
        organizationId: input.organizationId, costLayerId: split.layerId,
        consumerType: 'ADO' as const, consumerId: journal.id, qtyConsumedBase: String(split.qtyConsumed),
        unitTotalCostMinor: split.unitTotalCostMinor, totalCostMinor: split.totalCostMinor, journalEntryId: journal.id,
      }))
    );

    return {
      voucherNo,
      totalCost: minorToNumber(consumed.totalCostMinor),
      splitCount: consumed.splits.length,
    };
  });
}
