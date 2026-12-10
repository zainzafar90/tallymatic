import { and, eq, inArray, ne } from 'drizzle-orm';
import {
  accounts,
  auditLogs,
  invoiceUnitSlices,
  journalEntries,
  journalLines,
  salesInvoices,
  salesReceipts,
  type TezAccountTx,
} from '@tezaccount/db';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';

export async function resolveEffectiveCreditConsumedTx(
  tx: TezAccountTx,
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

    return parsed > creditDoc.totalMinor ? creditDoc.totalMinor : parsed;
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
  tx: TezAccountTx,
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

export async function resolveRemainingCreditByUnitTx(
  tx: TezAccountTx,
  organizationId: string,
  customerId: string
): Promise<Map<string, bigint>> {
  const [[debtorsAcct], openSlices] = await Promise.all([
    tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.organizationId, organizationId), eq(accounts.code, NOMINAL_CODES.DEBTORS)))
      .limit(1),
    tx
      .select({ businessUnitId: invoiceUnitSlices.businessUnitId, remaining: invoiceUnitSlices.remainingAmountMinor })
      .from(invoiceUnitSlices)
      .innerJoin(salesInvoices, eq(invoiceUnitSlices.documentId, salesInvoices.id))
      .where(
        and(
          eq(invoiceUnitSlices.organizationId, organizationId),
          eq(invoiceUnitSlices.documentType, 'SI'),
          eq(salesInvoices.customerId, customerId),
          eq(salesInvoices.docType, 'SI'),
          inArray(salesInvoices.status, ['approved', 'partially_paid'])
        )
      ),
  ]);

  if (!debtorsAcct) {
    return new Map();
  }

  const arLines = await tx
    .select({
      businessUnitId: journalLines.businessUnitId,
      debit: journalLines.debitBaseMinor,
      credit: journalLines.creditBaseMinor,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
    .where(
      and(
        eq(journalLines.organizationId, organizationId),
        eq(journalLines.accountId, debtorsAcct.id),
        eq(journalLines.partyType, 'customer'),
        eq(journalLines.partyId, customerId),
        inArray(journalEntries.status, ['posted', 'reversed'])
      )
    );
  const openByUnit = new Map<string, bigint>();
  const glNetByUnit = new Map<string, bigint>();

  for (const sl of openSlices) {
    openByUnit.set(sl.businessUnitId, (openByUnit.get(sl.businessUnitId) ?? 0n) + sl.remaining);
  }

  for (const jl of arLines) {
    if (jl.businessUnitId) {
      glNetByUnit.set(jl.businessUnitId, (glNetByUnit.get(jl.businessUnitId) ?? 0n) + jl.debit - jl.credit);
    }
  }

  const availByUnit = new Map<string, bigint>();
  const allUnits = new Set([...openByUnit.keys(), ...glNetByUnit.keys()]);

  for (const unitId of allUnits) {
    const avail = (openByUnit.get(unitId) ?? 0n) - (glNetByUnit.get(unitId) ?? 0n);

    if (avail > 0n) {
      availByUnit.set(unitId, avail);
    }
  }

  return availByUnit;
}
