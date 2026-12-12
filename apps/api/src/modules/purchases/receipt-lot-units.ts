import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  accounts, auditLogs, goodsReceiptLines, journalLines, supplierBills, inventoryCostLayers as layers, type TezAccountTx,
} from '@tezaccount/db';
import { StateConflictError } from '../../infra/errors.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

export async function receivingUnitsTx(tx: TezAccountTx, layerIds: string[]) {
  const units = new Map<string, string>();

  if (!layerIds.length) {
    return units;
  }

  const selected = await tx.select({
    id: layers.id, sourceType: layers.sourceType, sourceId: layers.sourceId, productId: layers.productId,
    receiptUnit: goodsReceiptLines.businessUnitId,
    billUnit: sql<string | null>`${auditLogs.diffJson}->'lotBusinessUnits'->>(${layers.lotId}::text)`,
  }).from(layers)
    .leftJoin(goodsReceiptLines, and(eq(layers.sourceType, 'GRN'), eq(goodsReceiptLines.lotId, layers.lotId)))
    .leftJoin(auditLogs, and(
      eq(layers.sourceType, 'VI'), eq(auditLogs.entityId, layers.sourceId),
      eq(auditLogs.eventType, 'post'), eq(auditLogs.entityType, 'supplier_bill')
    ))
    .where(inArray(layers.id, layerIds));

  for (const row of selected) {
    const unit = row.receiptUnit ?? row.billUnit;

    if (unit) {
      units.set(row.id, unit);
    }
  }

  const legacy = selected.filter(row => row.sourceType === 'VI' && !units.has(row.id));

  if (!legacy.length) {
    return units;
  }

  const rows = await tx.select({
    id: supplierBills.id, product: journalLines.productId, unit: journalLines.businessUnitId,
  }).from(supplierBills)
    .innerJoin(journalLines, eq(journalLines.journalEntryId, supplierBills.journalEntryId))
    .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(inArray(supplierBills.id, legacy.map(l => l.sourceId)), eq(accounts.code, NOMINAL_CODES.STOCK)));

  for (const layer of legacy) {
    const matching = rows.filter(row => row.id === layer.sourceId && row.product === layer.productId);
    const unit = matching[0]?.unit;

    if (!unit || matching.some(row => row.unit !== unit)) {
      throw new StateConflictError('Cannot identify the receiving Business Unit for this earlier Supplier Bill');
    }

    units.set(layer.id, unit);
  }

  return units;
}

export async function stockCostByUnitTx(
  tx: TezAccountTx, splits: Array<{ layerId: string; totalCostMinor: bigint }>, fallbackUnitId: string
) {
  const costs = new Map<string, bigint>();

  const units = await receivingUnitsTx(tx, splits.map(split => split.layerId));

  for (const split of splits) {
    if (split.totalCostMinor > 0n) {
      const unit = units.get(split.layerId) ?? fallbackUnitId;

      costs.set(unit, (costs.get(unit) ?? 0n) + split.totalCostMinor);
    }
  }

  return costs;
}
