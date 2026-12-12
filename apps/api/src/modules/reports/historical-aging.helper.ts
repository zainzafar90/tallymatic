import { and, eq, sql } from 'drizzle-orm';
import {
  auditLogs, claims, journalEntries, receiptUnitAllocations,
  salesInvoiceLines, salesInvoices, salesReceipts, supplierBills, supplierPayments,
  type TezAccountTx,
} from '@tezaccount/db';
import { tryFastCurrentOpenDocsTx } from './historical-fastpath.helper.js';

export interface HistoricalOpenDoc {
  partyId: string;
  date: string;
  number: string;
  dueDate: string;
  balanceMinor: bigint;
}

export async function loadHistoricalOpenDocsTx(
  tx: TezAccountTx,
  orgId: string,
  partyType: 'customer' | 'supplier',
  asOfDate: string
): Promise<HistoricalOpenDoc[]> {
  const fastDocs = await tryFastCurrentOpenDocsTx(tx, orgId, partyType, asOfDate);

  if (fastDocs) {
    return fastDocs;
  }

  const [jeRows, allocRows] = await Promise.all([
    tx.select({
      id: journalEntries.id, voucherType: journalEntries.voucherType,
      sourceEntityType: journalEntries.sourceEntityType, sourceEntityId: journalEntries.sourceEntityId,
      entryDate: journalEntries.entryDate, status: journalEntries.status, reversedByEntryId: journalEntries.reversedByEntryId,
    }).from(journalEntries).where(eq(journalEntries.organizationId, orgId)),
    tx.select().from(receiptUnitAllocations).where(eq(receiptUnitAllocations.organizationId, orgId)),
  ]);
  const jeDateById = new Map(jeRows.map((j) => [j.id, j.entryDate]));
  const isVoidedAsOf = (status: string, voidedByJournalId: string | null): boolean => {
    if (status !== 'voided' && status !== 'reversed') {
      return false;
    }

    const vDate = voidedByJournalId ? jeDateById.get(voidedByJournalId) : undefined;

    return !vDate || vDate <= asOfDate;
  };
  const activeCnIds = new Set(
    jeRows
      .filter((j) => j.voucherType === 'CN' && j.entryDate <= asOfDate && !isVoidedAsOf(j.status, j.reversedByEntryId))
      .map((j) => j.id)
  );
  const activeScOffsetJeIds = new Set(
    jeRows
      .filter((j) => j.sourceEntityType === 'sales_credit_offset' && j.entryDate <= asOfDate && !isVoidedAsOf(j.status, j.reversedByEntryId))
      .map((j) => j.id)
  );

  if (partyType === 'customer') {
    const [invRows, rcpRows, claimRows, creditPosts] = await Promise.all([
      tx.select().from(salesInvoices).where(eq(salesInvoices.organizationId, orgId)),
      tx.select().from(salesReceipts).where(eq(salesReceipts.organizationId, orgId)),
      tx.select().from(claims).where(eq(claims.organizationId, orgId)),
      tx.select({
        id: auditLogs.entityId, invoiceId: salesInvoiceLines.invoiceId,
        applied: sql<string | null>`${auditLogs.diffJson}->>'appliedToInvoice'`,
      }).from(auditLogs)
        .leftJoin(salesInvoiceLines, sql`${salesInvoiceLines.id}::text = ${auditLogs.diffJson}->'sourceLines'->0->>'sourceLineId'`)
        .where(and(eq(auditLogs.organizationId, orgId), eq(auditLogs.entityType, 'sales_credit'), eq(auditLogs.eventType, 'post'))),
    ]);

    const activeSrIds = new Set(
      rcpRows
        .filter((r) => r.receiptDate <= asOfDate && !isVoidedAsOf(r.status, r.voidedByJournalId))
        .map((r) => r.id)
    );
    const paidByInv = new Map<string, bigint>();
    const postBySc = new Map(creditPosts.map(p => [p.id, p]));
    const scIdByOffsetJe = new Map(jeRows.filter(j => j.sourceEntityType === 'sales_credit_offset').map(j => [j.id, j.sourceEntityId]));
    const otherUsesBySc = new Map<string, bigint>();

    for (const a of allocRows) {
      if (a.settlementType === 'SR' && activeSrIds.has(a.settlementId)) {
        const atIdx = a.allocationMode.indexOf('@');
        const allocDate = atIdx >= 0 ? a.allocationMode.slice(atIdx + 1) : null;

        if (!allocDate || allocDate <= asOfDate) {
          paidByInv.set(a.documentId, (paidByInv.get(a.documentId) ?? 0n) + a.allocatedAmountMinor);
        }
      } else if ((a.settlementType === 'CN_AR' && activeCnIds.has(a.settlementId)) ||
        (a.settlementType === 'SC_OFFSET' && activeScOffsetJeIds.has(a.settlementId))) {
        paidByInv.set(a.documentId, (paidByInv.get(a.documentId) ?? 0n) + a.allocatedAmountMinor);
      }

      /* Lifetime consumption includes later offsets and refunds. */
      const scId = a.settlementType === 'RSR_SC' ? a.documentId : scIdByOffsetJe.get(a.settlementId);

      if (scId) {
        otherUsesBySc.set(scId, (otherUsesBySc.get(scId) ?? 0n) + a.allocatedAmountMinor);
      }
    }

    const invoiceByRef = new Map(invRows.filter(i => i.docType === 'SI')
      .map(i => [`${i.branchId ?? ''}::${i.customerId}::${i.invoiceNumber}`, i.id]));

    for (const sc of invRows) {
      if (sc.docType === 'SC' && sc.invoiceDate <= asOfDate && !isVoidedAsOf(sc.status, sc.voidedByJournalId) && sc.reference) {
        const post = postBySc.get(sc.id);
        const applied = post?.applied;
        const fallback = sc.creditedMinor - (otherUsesBySc.get(sc.id) ?? 0n);
        const sourcePortion = applied && /^\d+$/.test(applied) ? BigInt(applied) : fallback;
        const sourceId = post?.invoiceId ?? invoiceByRef.get(`${sc.branchId ?? ''}::${sc.customerId}::${sc.reference}`);

        if (sourceId && sourcePortion > 0n) {
          paidByInv.set(sourceId, (paidByInv.get(sourceId) ?? 0n) + sourcePortion);
        }
      }
    }

    for (const claim of claimRows) {
      const { sourceInvoiceId, journalEntryId, claimDate, claimStatus, resolution } = claim;

      if (!sourceInvoiceId || !journalEntryId || claimDate > asOfDate || claimStatus === 'rejected' || resolution === 'direct_swap') {
        continue;
      }

      const applied = claim.approvedAmountMinor - (claim.cashRefundMinor ?? 0n) - (claim.customerCreditLeftoverMinor ?? 0n);

      if (applied > 0n) {
        paidByInv.set(sourceInvoiceId, (paidByInv.get(sourceInvoiceId) ?? 0n) + applied);
      }
    }

    const docs: HistoricalOpenDoc[] = [];

    for (const inv of invRows) {
      const recognitionDate = inv.origin === 'opening_balance' && inv.journalEntryId ? (jeDateById.get(inv.journalEntryId) ?? inv.invoiceDate) : inv.invoiceDate;

      if (inv.docType !== 'SI' || recognitionDate > asOfDate || inv.status === 'draft' || inv.status === 'pending_approval') {
        continue;
      }

      if (isVoidedAsOf(inv.status, inv.voidedByJournalId)) {
        continue;
      }

      const settled = paidByInv.get(inv.id) ?? 0n;
      const balanceMinor = inv.totalMinor > settled ? inv.totalMinor - settled : 0n;

      if (balanceMinor > 0n) {
        docs.push({ partyId: inv.customerId, date: inv.invoiceDate, number: inv.invoiceNumber, dueDate: inv.dueDate, balanceMinor });
      }
    }

    return docs;
  }

  const [billRows, payRows] = await Promise.all([
    tx.select().from(supplierBills).where(eq(supplierBills.organizationId, orgId)),
    tx.select().from(supplierPayments).where(eq(supplierPayments.organizationId, orgId)),
  ]);
  const activeVpIds = new Set(
    payRows
      .filter((p) => p.paymentDate <= asOfDate && !isVoidedAsOf(p.status, p.voidedByJournalId))
      .map((p) => p.id)
  );
  const activeVcIds = new Set(
    billRows
      .filter((b) => b.docType === 'VC' && b.billDate <= asOfDate && !isVoidedAsOf(b.status, b.voidedByJournalId))
      .map((b) => b.id)
  );
  const settledByBill = new Map<string, bigint>();

  for (const a of allocRows) {
    if (
      (a.settlementType === 'VP' && activeVpIds.has(a.settlementId)) ||
      (a.settlementType === 'VC' && activeVcIds.has(a.settlementId)) ||
      (a.settlementType === 'CN_AP' && activeCnIds.has(a.settlementId))
    ) {
      settledByBill.set(a.documentId, (settledByBill.get(a.documentId) ?? 0n) + a.allocatedAmountMinor);
    }
  }

  const docs: HistoricalOpenDoc[] = [];

  for (const bill of billRows) {
    const recognitionDate = bill.origin === 'opening_balance' && bill.journalEntryId ? (jeDateById.get(bill.journalEntryId) ?? bill.billDate) : bill.billDate;

    if (bill.docType !== 'VI' || recognitionDate > asOfDate || bill.status === 'draft' || bill.status === 'pending_approval') {
      continue;
    }

    if (isVoidedAsOf(bill.status, bill.voidedByJournalId)) {
      continue;
    }

    const settled = settledByBill.get(bill.id) ?? 0n;
    const balanceMinor = bill.totalMinor > settled ? bill.totalMinor - settled : 0n;

    if (balanceMinor > 0n) {
      docs.push({ partyId: bill.supplierId, date: bill.billDate, number: bill.billNumber, dueDate: bill.dueDate, balanceMinor });
    }
  }

  return docs;
}
