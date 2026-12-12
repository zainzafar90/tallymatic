import { inArray, sql } from 'drizzle-orm';
import { landedCosts, type TezAccountTx } from '@tezaccount/db';
import { StateConflictError } from '../../infra/errors.js';

interface Issue {
  id: string;
  costLayerId: string;
  totalCostMinor: bigint;
  createdAt: Date;
}

/* Caller locks the source layers first. */
export async function returnCostsTx<T extends Issue>(tx: TezAccountTx, issues: T[], date?: string) {
  if (!issues.length) {
    return issues;
  }

  const ids = [...new Set(issues.map(row => row.costLayerId))];
  const charges = await tx.select({
    date: landedCosts.date, createdAt: landedCosts.createdAt, allocations: landedCosts.allocationsJson,
  }).from(landedCosts).where(sql`exists (
    select 1 from jsonb_array_elements(${landedCosts.allocationsJson}) as allocation
    where ${inArray(sql`allocation->>'layerId'`, ids)} and (allocation->>'cogsCatchupMinor')::numeric > 0
  )`);
  const requested = new Set(issues.map(row => row.id));
  const shares = new Map<string, bigint>();
  const legacy = new Map<string, Date>();

  for (const charge of charges) {
    for (const row of charge.allocations) {
      if (!row.cogsByConsumption && BigInt(row.cogsCatchupMinor ?? '0') > 0n) {
        const previous = legacy.get(row.layerId);

        if (!previous || previous < charge.createdAt) {
          legacy.set(row.layerId, charge.createdAt);
        }
      }

      for (const [id, amount] of Object.entries(row.cogsByConsumption ?? {})) {
        if (!requested.has(id) || BigInt(amount) === 0n) {
          continue;
        }

        if (!date || charge.date > date) {
          throw new StateConflictError('Use a Sales Credit or Claim dated on or after the Landed Cost');
        }

        shares.set(id, (shares.get(id) ?? 0n) + BigInt(amount));
      }
    }
  }

  return issues.map(issue => {
    const share = shares.get(issue.id) ?? 0n;
    const unknown = legacy.get(issue.costLayerId);

    if (unknown && unknown >= issue.createdAt) {
      throw new StateConflictError('Review earlier Landed Costs without a recorded share for this sale');
    }

    return { ...issue, totalCostMinor: issue.totalCostMinor + share };
  });
}
