import { and, eq, gte, lte, ne } from 'drizzle-orm';
import type { CashBasisSettlementLink, UnitCashSettlementRatio } from '@tallymatic/accounting-core';
import {
  invoiceUnitSlices,
  journalEntries,
  receiptUnitAllocations,
  salesInvoiceLines,
  salesInvoices,
  salesReceipts,
  supplierBills,
  supplierPayments,
  type TallymaticTx,
} from '@tallymatic/db';
import type { MinorUnits } from '@tallymatic/shared';

interface UnitSliceSummary {
  documentId: string;
  businessUnitId: string;
  originalAmountMinor: MinorUnits;
}

function buildLinksForDocuments(params: {
  docs: Array<{ id: string; journalEntryId: string | null; totalMinor: MinorUnits }>;
  slices: UnitSliceSummary[];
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

  const slicesByDoc = new Map<string, UnitSliceSummary[]>();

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
  const receiptFilters = [ne(salesReceipts.status, 'voided')];
  const payFilters = [ne(supplierPayments.status, 'voided')];
  const contraFilters = [eq(journalEntries.voucherType, 'CN'), eq(journalEntries.status, 'posted')];
  const rsrFilters = [eq(journalEntries.voucherType, 'RSR'), eq(journalEntries.status, 'posted')];

  if (options?.fromDate) {
    receiptFilters.push(gte(salesReceipts.receiptDate, options.fromDate));
    payFilters.push(gte(supplierPayments.paymentDate, options.fromDate));
    contraFilters.push(gte(journalEntries.entryDate, options.fromDate));
    rsrFilters.push(gte(journalEntries.entryDate, options.fromDate));
  }

  if (options?.toDate) {
    receiptFilters.push(lte(salesReceipts.receiptDate, options.toDate));
    payFilters.push(lte(supplierPayments.paymentDate, options.toDate));
    contraFilters.push(lte(journalEntries.entryDate, options.toDate));
    rsrFilters.push(lte(journalEntries.entryDate, options.toDate));
  }

  const [invoices, invLines, bills, allSlices, receipts, payments, contras, rsrJournals, allocations] = await Promise.all([
    tx.select().from(salesInvoices).where(ne(salesInvoices.status, 'voided')),
    tx
      .select({
        invoiceId: salesInvoiceLines.invoiceId,
        businessUnitId: salesInvoiceLines.businessUnitId,
        lineTotalMinor: salesInvoiceLines.lineTotalMinor,
      })
      .from(salesInvoiceLines),
    tx.select().from(supplierBills).where(and(eq(supplierBills.docType, 'VI'), ne(supplierBills.status, 'voided'))),
    tx.select().from(invoiceUnitSlices),
    tx.select().from(salesReceipts).where(and(...receiptFilters)),
    tx.select().from(supplierPayments).where(and(...payFilters)),
    tx.select({ id: journalEntries.id }).from(journalEntries).where(and(...contraFilters)),
    tx.select({ id: journalEntries.id }).from(journalEntries).where(and(...rsrFilters)),
    tx.select().from(receiptUnitAllocations),
  ]);

  const contraIds = contras.map((c) => c.id);
  const siDocs = invoices.filter((doc) => doc.docType === 'SI');
  const scDocs = invoices.filter((doc) => doc.docType === 'SC');
  const scDocIds = new Set(scDocs.map((doc) => doc.id));
  const scSliceTotals = new Map<string, UnitSliceSummary>();

  for (const line of invLines) {
    if (!scDocIds.has(line.invoiceId)) {
      continue;
    }

    const key = `${line.invoiceId}::${line.businessUnitId}`;
    const existing = scSliceTotals.get(key);

    if (existing) {
      existing.originalAmountMinor += line.lineTotalMinor;
    } else {
      scSliceTotals.set(key, {
        documentId: line.invoiceId,
        businessUnitId: line.businessUnitId,
        originalAmountMinor: line.lineTotalMinor,
      });
    }
  }

  const arLinks = buildLinksForDocuments({
    docs: siDocs,
    slices: allSlices.filter((s) => s.documentType === 'SI'),
    allocations,
    allowedTypes: new Set(['SR', 'CN_AR']),
    validSettlementIds: new Set([...receipts.map((r) => r.id), ...contraIds]),
  });
  const scRefundLinks = buildLinksForDocuments({
    docs: scDocs,
    slices: [...scSliceTotals.values()],
    allocations,
    allowedTypes: new Set(['RSR_SC']),
    validSettlementIds: new Set(rsrJournals.map((j) => j.id)),
  });
  const apLinks = buildLinksForDocuments({
    docs: bills,
    slices: allSlices.filter((s) => s.documentType === 'VI'),
    allocations,
    allowedTypes: new Set(['VP', 'CN_AP']),
    validSettlementIds: new Set([...payments.map((p) => p.id), ...contraIds]),
  });

  return [...arLinks, ...scRefundLinks, ...apLinks];
}
