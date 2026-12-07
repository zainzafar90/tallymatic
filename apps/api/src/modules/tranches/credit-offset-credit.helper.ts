import { and, eq, inArray, ne } from 'drizzle-orm';
import { auditLogs, salesInvoices, salesReceipts, type TallymaticTx } from '@tallymatic/db';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';

export async function resolveEffectiveCreditConsumedTx(
  tx: TallymaticTx,
  organizationId: string,
  creditDoc: typeof salesInvoices.$inferSelect
): Promise<bigint> {
  if (creditDoc.creditedMinor > 0n) {
    return creditDoc.creditedMinor;
  }

  /* Backfill pre-branch SC consumption recorded in post audit log */
  const [postAudit] = await tx
    .select({ diffJson: auditLogs.diffJson })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.organizationId, organizationId),
        eq(auditLogs.entityType, 'sales_credit'),
        eq(auditLogs.entityId, creditDoc.id),
        eq(auditLogs.eventType, 'post')
      )
    )
    .limit(1);
  const diff = postAudit?.diffJson as Record<string, unknown> | null | undefined;
  const rawApplied = diff?.appliedToInvoice;

  if (typeof rawApplied === 'string' && /^\d+$/.test(rawApplied)) {
    const parsed = BigInt(rawApplied);

    if (parsed > 0n) {
      return parsed > creditDoc.totalMinor ? creditDoc.totalMinor : parsed;
    }
  }

  if (creditDoc.reference) {
    const [sourceInv] = await tx
      .select({ creditedMinor: salesInvoices.creditedMinor })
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

    if (sourceInv && sourceInv.creditedMinor > 0n) {
      return sourceInv.creditedMinor > creditDoc.totalMinor ? creditDoc.totalMinor : sourceInv.creditedMinor;
    }
  }

  return 0n;
}

export async function resolveAuthoritativeNonReceiptCreditTx(
  tx: TallymaticTx,
  organizationId: string,
  customerId: string
): Promise<bigint> {
  const [balMap, openInvs, activeRcps] = await Promise.all([
    queryPartyBalancesAsOfTx(tx, organizationId, 'customer'),
    tx
      .select({ balanceDueMinor: salesInvoices.balanceDueMinor })
      .from(salesInvoices)
      .where(
        and(
          eq(salesInvoices.organizationId, organizationId),
          eq(salesInvoices.customerId, customerId),
          eq(salesInvoices.docType, 'SI'),
          inArray(salesInvoices.status, ['approved', 'partially_paid'])
        )
      ),
    tx
      .select({ unallocatedMinor: salesReceipts.unallocatedMinor })
      .from(salesReceipts)
      .where(
        and(
          eq(salesReceipts.organizationId, organizationId),
          eq(salesReceipts.customerId, customerId),
          ne(salesReceipts.status, 'voided')
        )
      ),
  ]);
  const openTotal = openInvs.reduce((s, r) => s + r.balanceDueMinor, 0n);
  const netLedger = balMap.get(customerId) ?? 0n;
  const rcpAdvance = activeRcps.reduce((s, r) => s + r.unallocatedMinor, 0n);
  const nonReceiptCredit = openTotal - netLedger - rcpAdvance;

  return nonReceiptCredit > 0n ? nonReceiptCredit : 0n;
}
