import { and, asc, eq, exists, inArray, ne } from 'drizzle-orm';
import { prorateReturnMinor, type LandedCostResult } from '@tezaccount/accounting-core';
import {
  claims, costLayerConsumptions as issues, inventoryCostLayers as layers, journalEntries,
  salesInvoiceLines as lines, type TezAccountTx,
} from '@tezaccount/db';
import { toMinor } from '@tezaccount/shared';
import { StateConflictError } from '../../infra/errors.js';

export async function allocateSoldCostTx(tx: TezAccountTx, allocation: LandedCostResult) {
  const charged = allocation.allocations.filter(row => row.cogsCatchupMinor > 0n);
  const result = new Map<string, { shares: Record<string, string>; byUnit: Map<string, bigint> }>();

  if (!charged.length) {
    return result;
  }

  const claimed = tx.select({ id: claims.id }).from(claims).where(and(
    eq(claims.sourceInvoiceLineId, lines.id), ne(claims.claimStatus, 'rejected')
  ));
  const sales = await tx.select({
    id: issues.id, layerId: issues.costLayerId, qty: issues.qtyConsumedBase,
    unitId: lines.businessUnitId, credited: lines.creditedQtyBase, claimed: exists(claimed).as('has_claim'),
    received: layers.qtyInBase, remaining: layers.qtyRemainingBase,
  }).from(issues)
    .innerJoin(layers, eq(layers.id, issues.costLayerId))
    .innerJoin(lines, eq(lines.id, issues.invoiceLineId))
    .innerJoin(journalEntries, eq(journalEntries.id, issues.journalEntryId))
    .where(and(
      inArray(issues.costLayerId, charged.map(row => row.layerId)), inArray(issues.consumerType, ['SI', 'GDN']),
      eq(journalEntries.status, 'posted')
    )).orderBy(asc(issues.createdAt), asc(issues.id));
  const byLayer = new Map<string, typeof sales>();

  for (const sale of sales) {
    if (sale.claimed || toMinor(sale.credited, 4) > 0n) {
      throw new StateConflictError('Cannot allocate Landed Costs across returned or claimed goods');
    }

    const rows = byLayer.get(sale.layerId) ?? [];

    rows.push(sale);
    byLayer.set(sale.layerId, rows);
  }

  for (const charge of charged) {
    const rows = byLayer.get(charge.layerId) ?? [];
    const first = rows[0];
    const total = rows.reduce((sum, row) => sum + toMinor(row.qty, 4), 0n);

    if (!first || total !== toMinor(first.received, 4) - toMinor(first.remaining, 4)) {
      throw new StateConflictError('Landed Costs require the original sold quantities');
    }

    const shares: Record<string, string> = {};
    const byUnit = new Map<string, bigint>();
    let prior = 0n;

    for (const row of rows) {
      const qty = toMinor(row.qty, 4);
      const share = prorateReturnMinor(charge.cogsCatchupMinor, total, qty, prior);

      if (share > 0n) {
        byUnit.set(row.unitId, (byUnit.get(row.unitId) ?? 0n) + share);
        shares[row.id] = share.toString();
      }

      prior += qty;
    }

    result.set(charge.layerId, { shares, byUnit });
  }

  return result;
}
