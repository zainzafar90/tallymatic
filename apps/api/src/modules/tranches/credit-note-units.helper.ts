import { and, eq, inArray } from 'drizzle-orm';
import { auditLogs, type TallymaticTx } from '@tallymatic/db';

function parseUnitBigIntRecord(raw: unknown): Map<string, bigint> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const out = new Map<string, bigint>();

  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && /^\d+$/.test(v)) {
      const val = BigInt(v);

      if (val > 0n) {
        out.set(k, val);
      }
    }
  }

  return out;
}

export async function resolveCreditNoteUnitBalanceTx(
  tx: TallymaticTx,
  organizationId: string,
  creditId: string
): Promise<Map<string, bigint> | null> {
  const logs = await tx
    .select({ eventType: auditLogs.eventType, diffJson: auditLogs.diffJson })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.organizationId, organizationId),
        eq(auditLogs.entityType, 'sales_credit'),
        eq(auditLogs.entityId, creditId),
        inArray(auditLogs.eventType, ['post', 'update', 'refund'])
      )
    );
  const postLog = logs.find((l) => l.eventType === 'post');
  const initial = parseUnitBigIntRecord((postLog?.diffJson as Record<string, unknown> | null)?.unappliedByUnit);

  if (!initial) {
    return null;
  }

  for (const log of logs) {
    if (log.eventType === 'post') {
      continue;
    }

    const used = parseUnitBigIntRecord((log.diffJson as Record<string, unknown> | null)?.sourceUnitDebits);

    if (!used) {
      continue;
    }

    for (const [unitId, amt] of used.entries()) {
      const cur = initial.get(unitId) ?? 0n;
      const next = cur > amt ? cur - amt : 0n;

      if (next > 0n) {
        initial.set(unitId, next);
      } else {
        initial.delete(unitId);
      }
    }
  }

  return initial;
}
