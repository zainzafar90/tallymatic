import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  costLayerConsumptions, journalEntries, landedCosts, type inventoryCostLayers, type TezAccountTx,
} from '@tezaccount/db';
import { StateConflictError } from '../../infra/errors.js';

export async function originalCostByLayerTx(tx: TezAccountTx, layers: (typeof inventoryCostLayers.$inferSelect)[]) {
  const basis = new Map<string, bigint>();

  for (const layer of layers) {
    if (layer.remainingCostMinor !== null) {
      basis.set(layer.id, layer.remainingCostMinor);
    }
  }

  if (!basis.size) {
    return basis;
  }

  const ids = [...basis.keys()];
  const issues = costLayerConsumptions;
  const sales = await tx.select({
    id: issues.costLayerId, cost: sql<string>`sum(${issues.totalCostMinor})::text`,
  }).from(issues)
    .innerJoin(journalEntries, eq(journalEntries.id, issues.journalEntryId))
    .where(and(inArray(issues.costLayerId, ids), eq(journalEntries.status, 'posted')))
    .groupBy(issues.costLayerId);

  for (const sale of sales) {
    basis.set(sale.id, (basis.get(sale.id) ?? 0n) + BigInt(sale.cost));
  }

  /* Remove only previously capitalized charges. */
  const id = sql<string>`allocation->>'layerId'`;
  const prior = await tx.select({
    id, cost: sql<string>`sum((allocation->>'inventoryCapitalizedMinor')::numeric)::text`,
  }).from(landedCosts)
    .innerJoin(sql`lateral jsonb_array_elements(${landedCosts.allocationsJson}) as allocation`, sql`true`)
    .where(inArray(id, ids)).groupBy(id);

  for (const charge of prior) {
    const amount = (basis.get(charge.id) ?? 0n) - BigInt(charge.cost);

    if (amount < 0n) {
      throw new StateConflictError('Stock does not reconcile with earlier Landed Costs');
    }

    basis.set(charge.id, amount);
  }

  return basis;
}
