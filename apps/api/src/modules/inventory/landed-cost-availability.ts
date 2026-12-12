import { and, gt, inArray, sql } from 'drizzle-orm';
import { landedCosts, type TezAccountTx } from '@tezaccount/db';

export async function landedCostLayersTx(tx: TezAccountTx, layerIds: string[], issueDate?: string) {
  if (!layerIds.length) {
    return new Set<string>();
  }

  const allocation = sql`lateral jsonb_array_elements(${landedCosts.allocationsJson}) as allocation`;
  const layerId = sql<string>`allocation->>'layerId'`;
  const charges = await tx.selectDistinct({ layerId }).from(landedCosts)
    .innerJoin(allocation, sql`true`)
    .where(and(
      issueDate ? gt(landedCosts.date, issueDate) : undefined,
      inArray(layerId, layerIds),
      sql`(allocation->>'allocatedTotalMinor')::numeric > 0`
    ));

  return new Set(charges.map(row => row.layerId));
}
