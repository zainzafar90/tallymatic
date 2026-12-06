import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import type { CashBasisSettlementLink, UnitCashSettlementRatio } from '@tallymatic/accounting-core';
import {
  invoiceUnitSlices,
  journalEntries,
  receiptUnitAllocations,
  salesInvoices,
  salesReceipts,
  supplierBills,
  supplierPayments,
  type TallymaticTx,
} from '@tallymatic/db';
import type { MinorUnits } from '@tallymatic/shared';

function buildLinksForDocuments(params: {
  docs: Array<{ id: string; journalEntryId: string | null; totalMinor: MinorUnits }>;
  slices: Array<typeof invoiceUnitSlices.$inferSelect>;
  allocations: Array<typeof receiptUnitAllocations.$inferSelect>;
  allowedTypes: Set<string>;
  validSettlementIds: Set<string>;
}): CashBasisSettlementLink[] {
  const paidByDocUnit = new Map<string, Map<string, MinorUnits>>();
  const paidByDoc = new Map<string, MinorUnits>();

  for (const alloc of params.allocations) {
    if (!params.allowedTypes.has(alloc.settlementType) || !params.validSettlementIds.has(alloc.settlementId)) {
      continue;
    }

    const unitMap = paidByDocUnit.get(alloc.documentId) ?? new Map<string, MinorUnits>();

    unitMap.set(alloc.businessUnitId, (unitMap.get(alloc.businessUnitId) ?? 0n) + alloc.allocatedAmountMinor);
    paidByDocUnit.set(alloc.documentId, unitMap);
    paidByDoc.set(alloc.documentId, (paidByDoc.get(alloc.documentId) ?? 0n) + alloc.allocatedAmountMinor);
  }

  const slicesByDoc = new Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>();

  for (const slice of params.slices) {
    const list = slicesByDoc.get(slice.documentId) ?? [];

    list.push(slice);
    slicesByDoc.set(slice.documentId, list);
  }

  const links: CashBasisSettlementLink[] = [];

  for (const doc of params.docs) {
    if (!doc.journalEntryId || doc.totalMinor <= 0n) {
      continue;
    }

    const settledMinor = paidByDoc.get(doc.id) ?? 0n;

    if (settledMinor <= 0n) {
      continue;
    }

    const unitMap = paidByDocUnit.get(doc.id) ?? new Map<string, MinorUnits>();
    const byBusinessUnit: Record<string, UnitCashSettlementRatio> = {};

    for (const slice of slicesByDoc.get(doc.id) ?? []) {
      byBusinessUnit[slice.businessUnitId] = {
        settledMinor: unitMap.get(slice.businessUnitId) ?? 0n,
        totalMinor: slice.originalAmountMinor,
      };
    }

    links.push({
      journalEntryId: doc.journalEntryId,
      settledMinor,
      totalMinor: doc.totalMinor,
      byBusinessUnit,
    });
  }

  return links;
}

export async function buildCashSettlementLinksTx(
  tx: TallymaticTx,
  options?: { fromDate?: string; toDate?: string }
): Promise<CashBasisSettlementLink[]> {
  const receiptFilters = [];
  const payFilters = [];
  const contraFilters = [eq(journalEntries.voucherType, 'CN'), inArray(journalEntries.status, ['posted', 'reversed'])];

  if (options?.fromDate) {
    receiptFilters.push(gte(salesReceipts.receiptDate, options.fromDate));
    payFilters.push(gte(supplierPayments.paymentDate, options.fromDate));
    contraFilters.push(gte(journalEntries.entryDate, options.fromDate));
  }

  if (options?.toDate) {
    receiptFilters.push(lte(salesReceipts.receiptDate, options.toDate));
    payFilters.push(lte(supplierPayments.paymentDate, options.toDate));
    contraFilters.push(lte(journalEntries.entryDate, options.toDate));
  }

  const [invoices, bills, allSlices, receipts, payments, contras, allocations] = await Promise.all([
    tx.select().from(salesInvoices),
    tx.select().from(supplierBills).where(eq(supplierBills.docType, 'VI')),
    tx.select().from(invoiceUnitSlices),
    receiptFilters.length > 0
      ? tx.select().from(salesReceipts).where(and(...receiptFilters))
      : tx.select().from(salesReceipts),
    payFilters.length > 0
      ? tx.select().from(supplierPayments).where(and(...payFilters))
      : tx.select().from(supplierPayments),
    tx.select({ id: journalEntries.id }).from(journalEntries).where(and(...contraFilters)),
    tx.select().from(receiptUnitAllocations),
  ]);

  const contraIds = contras.map((c) => c.id);
  const arLinks = buildLinksForDocuments({
    docs: invoices,
    slices: allSlices.filter((s) => s.documentType === 'SI'),
    allocations,
    allowedTypes: new Set(['SR', 'CN_AR']),
    validSettlementIds: new Set([...receipts.map((r) => r.id), ...contraIds]),
  });
  const apLinks = buildLinksForDocuments({
    docs: bills,
    slices: allSlices.filter((s) => s.documentType === 'VI'),
    allocations,
    allowedTypes: new Set(['VP', 'CN_AP']),
    validSettlementIds: new Set([...payments.map((p) => p.id), ...contraIds]),
  });

  return [...arLinks, ...apLinks];
}
