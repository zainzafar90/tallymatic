import { and, eq, inArray } from 'drizzle-orm';
import {
  accounts,
  claims,
  journalEntries,
  journalLines,
  receiptUnitAllocations,
  salesInvoices,
  salesReceipts,
  supplierBills,
  supplierPayments,
  type TezAccountTx,
} from '@tezaccount/db';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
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
  const scIdByOffsetJe = new Map<string, string>();

  for (const j of jeRows) {
    if (j.sourceEntityType === 'sales_credit_offset' && j.sourceEntityId && activeScOffsetJeIds.has(j.id)) {
      scIdByOffsetJe.set(j.id, j.sourceEntityId);
    }
  }

  if (partyType === 'customer') {
    const [invRows, rcpRows, claimRows, [debtorsAcct]] = await Promise.all([
      tx.select().from(salesInvoices).where(eq(salesInvoices.organizationId, orgId)),
      tx.select().from(salesReceipts).where(eq(salesReceipts.organizationId, orgId)),
      tx.select().from(claims).where(eq(claims.organizationId, orgId)),
      tx.select({ id: accounts.id }).from(accounts)
        .where(and(eq(accounts.organizationId, orgId), eq(accounts.code, NOMINAL_CODES.DEBTORS))).limit(1),
    ]);

    const activeSrIds = new Set(
      rcpRows
        .filter((r) => r.receiptDate <= asOfDate && !isVoidedAsOf(r.status, r.voidedByJournalId))
        .map((r) => r.id)
    );
    const paidByInv = new Map<string, bigint>();
    const offsetUsedBySc = new Map<string, bigint>();

    for (const a of allocRows) {
      if (a.settlementType === 'SR' && activeSrIds.has(a.settlementId)) {
        const atIdx = a.allocationMode.indexOf('@');
        const allocDate = atIdx >= 0 ? a.allocationMode.slice(atIdx + 1) : null;

        if (!allocDate || allocDate <= asOfDate) {
          paidByInv.set(a.documentId, (paidByInv.get(a.documentId) ?? 0n) + a.allocatedAmountMinor);
        }
      } else if (a.settlementType === 'CN_AR' && activeCnIds.has(a.settlementId)) {
        paidByInv.set(a.documentId, (paidByInv.get(a.documentId) ?? 0n) + a.allocatedAmountMinor);
      } else if (a.settlementType === 'SC_OFFSET' && activeScOffsetJeIds.has(a.settlementId)) {
        paidByInv.set(a.documentId, (paidByInv.get(a.documentId) ?? 0n) + a.allocatedAmountMinor);
        const scId = scIdByOffsetJe.get(a.settlementId);

        if (scId) {
          offsetUsedBySc.set(scId, (offsetUsedBySc.get(scId) ?? 0n) + a.allocatedAmountMinor);
        }
      }
    }

    const scByKey = new Map<string, bigint>();

    for (const sc of invRows) {
      if (sc.docType === 'SC' && sc.invoiceDate <= asOfDate && !isVoidedAsOf(sc.status, sc.voidedByJournalId) && sc.reference) {
        const offsetElsewhere = offsetUsedBySc.get(sc.id) ?? 0n;
        const sourcePortion = sc.totalMinor > offsetElsewhere ? sc.totalMinor - offsetElsewhere : 0n;
        const key = `${sc.branchId ?? ''}::${sc.customerId}::${sc.reference}`;

        scByKey.set(key, (scByKey.get(key) ?? 0n) + sourcePortion);
      }
    }

      const activeClaims = claimRows.filter(
      (cl) => cl.sourceInvoiceId && cl.journalEntryId && cl.claimDate <= asOfDate && cl.claimStatus !== 'rejected' && cl.resolution !== 'direct_swap'
    );
    const claimJeIds = [...new Set(activeClaims.map((c) => c.journalEntryId).filter((id): id is string => Boolean(id)))];
    const arClaimLines = debtorsAcct && claimJeIds.length > 0
      ? await tx.select({ journalEntryId: journalLines.journalEntryId, creditBaseMinor: journalLines.creditBaseMinor })
          .from(journalLines)
          .where(and(eq(journalLines.organizationId, orgId), eq(journalLines.accountId, debtorsAcct.id), inArray(journalLines.journalEntryId, claimJeIds)))
      : [];
    const arCreditByJe = new Map<string, bigint>();

    for (const jl of arClaimLines) {
      arCreditByJe.set(jl.journalEntryId, (arCreditByJe.get(jl.journalEntryId) ?? 0n) + jl.creditBaseMinor);
    }

    const claimByInv = new Map<string, bigint>();

    for (const cl of activeClaims) {
      const arReduced = cl.journalEntryId ? (arCreditByJe.get(cl.journalEntryId) ?? 0n) : 0n;

      if (cl.sourceInvoiceId && arReduced > 0n) {
        claimByInv.set(cl.sourceInvoiceId, (claimByInv.get(cl.sourceInvoiceId) ?? 0n) + arReduced);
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

      const scKey = `${inv.branchId ?? ''}::${inv.customerId}::${inv.invoiceNumber}`;
      const settled = (paidByInv.get(inv.id) ?? 0n) + (scByKey.get(scKey) ?? 0n) + (claimByInv.get(inv.id) ?? 0n);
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
