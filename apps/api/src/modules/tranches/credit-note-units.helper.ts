import { and, eq, inArray, ne } from 'drizzle-orm';
import {
  auditLogs,
  invoiceUnitSlices,
  salesInvoiceLines,
  salesInvoices,
  type TezAccountTx,
} from '@tezaccount/db';
import { DomainError } from '../../infra/errors.js';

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

async function resolveLegacyCreditNoteUnitsTx(
  tx: TezAccountTx,
  organizationId: string,
  creditDoc: typeof salesInvoices.$inferSelect,
  postDiff: Record<string, unknown> | null | undefined
): Promise<Map<string, bigint>> {
  const creditLines = await tx
    .select({ businessUnitId: salesInvoiceLines.businessUnitId, lineTotalMinor: salesInvoiceLines.lineTotalMinor })
    .from(salesInvoiceLines)
    .where(and(eq(salesInvoiceLines.organizationId, organizationId), eq(salesInvoiceLines.invoiceId, creditDoc.id)));
  const scUnitTotals = new Map<string, bigint>();

  for (const line of creditLines) {
    scUnitTotals.set(line.businessUnitId, (scUnitTotals.get(line.businessUnitId) ?? 0n) + line.lineTotalMinor);
  }

  const rawApplied = postDiff?.appliedToInvoice;
  const initialApplied =
    typeof rawApplied === 'string' && /^\d+$/.test(rawApplied) ? BigInt(rawApplied) : null;

  if (initialApplied === 0n) {
    return scUnitTotals;
  }

  if (initialApplied !== null && initialApplied >= creditDoc.totalMinor) {
    return new Map();
  }

  if (initialApplied !== null && scUnitTotals.size === 1) {
    const onlyUnit = [...scUnitTotals.keys()][0];

    return onlyUnit ? new Map([[onlyUnit, creditDoc.totalMinor - initialApplied]]) : new Map();
  }

  if (creditDoc.reference) {
    const [sourceInv] = await tx
      .select({ id: salesInvoices.id })
      .from(salesInvoices)
      .where(
        and(
          eq(salesInvoices.organizationId, organizationId),
          eq(salesInvoices.customerId, creditDoc.customerId),
          eq(salesInvoices.docType, 'SI'),
          eq(salesInvoices.invoiceNumber, creditDoc.reference)
        )
      )
      .limit(1);
    const siblingScs = await tx
      .select({ id: salesInvoices.id })
      .from(salesInvoices)
      .where(
        and(
          eq(salesInvoices.organizationId, organizationId),
          eq(salesInvoices.customerId, creditDoc.customerId),
          eq(salesInvoices.docType, 'SC'),
          eq(salesInvoices.reference, creditDoc.reference),
          ne(salesInvoices.status, 'voided')
        )
      );

    if (sourceInv && siblingScs.length === 1) {
      const slices = await tx
        .select({ businessUnitId: invoiceUnitSlices.businessUnitId, creditedAmountMinor: invoiceUnitSlices.creditedAmountMinor })
        .from(invoiceUnitSlices)
        .where(
          and(
            eq(invoiceUnitSlices.organizationId, organizationId),
            eq(invoiceUnitSlices.documentType, 'SI'),
            eq(invoiceUnitSlices.documentId, sourceInv.id)
          )
        );
      const creditedByUnit = new Map(slices.map((s) => [s.businessUnitId, s.creditedAmountMinor]));
      const deduced = new Map<string, bigint>();
      let deducedSum = 0n;

      for (const [unitId, scAmt] of scUnitTotals.entries()) {
        const applied = creditedByUnit.get(unitId) ?? 0n;
        const rem = scAmt > applied ? scAmt - applied : 0n;

        if (rem > 0n) {
          deduced.set(unitId, rem);
          deducedSum += rem;
        }
      }

      const expected = initialApplied !== null ? creditDoc.totalMinor - initialApplied : deducedSum;

      if (deducedSum === expected) {
        return deduced;
      }
    }
  }

  throw new DomainError(
    'Legacy multi-division credit note lacks unambiguous per-division provenance',
    400,
    'AMBIGUOUS_LEGACY_CREDIT_PROVENANCE'
  );
}

export async function resolveCreditNoteUnitBalanceTx(
  tx: TezAccountTx,
  organizationId: string,
  creditDoc: typeof salesInvoices.$inferSelect
): Promise<Map<string, bigint>> {
  const logs = await tx
    .select({ eventType: auditLogs.eventType, diffJson: auditLogs.diffJson })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.organizationId, organizationId),
        eq(auditLogs.entityType, 'sales_credit'),
        eq(auditLogs.entityId, creditDoc.id),
        inArray(auditLogs.eventType, ['post', 'update', 'refund'])
      )
    );
  const postLog = logs.find((l) => l.eventType === 'post');
  const postDiff = postLog?.diffJson as Record<string, unknown> | null | undefined;
  const initial =
    parseUnitBigIntRecord(postDiff?.unappliedByUnit) ??
    (await resolveLegacyCreditNoteUnitsTx(tx, organizationId, creditDoc, postDiff));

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
