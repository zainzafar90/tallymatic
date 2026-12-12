import { cashSettlementDatesTx } from './cash-settlement-dates.query.js';
import { and, eq, isNotNull, ne, or, sql } from 'drizzle-orm';
import type { CashBasisSettlementLink, UnitCashSettlementRatio } from '@tezaccount/accounting-core';
import {
  invoiceUnitSlices,
  journalEntries,
  salesInvoiceLines,
  salesInvoices,
  supplierBills,
  type TezAccountTx,
} from '@tezaccount/db';
import type { MinorUnits } from '@tezaccount/shared';

interface UnitSliceSummary {
  documentId: string;
  businessUnitId: string;
  originalAmountMinor: MinorUnits;
}

function buildLinksForDocuments(params: {
  docs: Array<{ id: string; journalEntryId: string | null; totalMinor: MinorUnits }>;
  slices: UnitSliceSummary[];
  allocations: Awaited<ReturnType<typeof cashSettlementDatesTx>>;
  allowedTypes: Set<string>;
}): CashBasisSettlementLink[] {
  const paidByDocUnit = new Map<string, Map<string, MinorUnits>>();
  const paidByDoc = new Map<string, MinorUnits>();

  for (const alloc of params.allocations) {
    if (!params.allowedTypes.has(alloc.settlementType)) {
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
  tx: TezAccountTx,
  org: string,
  options?: { fromDate?: string; toDate?: string }
): Promise<CashBasisSettlementLink[]> {
  const allocations = await cashSettlementDatesTx(tx, org, options?.toDate);

  if (!allocations.length) {
    return [];
  }

  const ids = [...new Set(allocations.map(a => a.documentId))];
  const included = sql`ANY(${sql.param(ids)}::uuid[])`;
  const invoices = await tx.select({
    reversed: journalEntries.entryDate, id: salesInvoices.id, docType: salesInvoices.docType, journalEntryId: salesInvoices.journalEntryId, totalMinor: salesInvoices.totalMinor,
  }).from(salesInvoices)
    .leftJoin(journalEntries, and(eq(journalEntries.id, salesInvoices.voidedByJournalId), eq(journalEntries.organizationId, org)))
    .where(and(
      eq(salesInvoices.organizationId, org), eq(salesInvoices.id, included),
      or(ne(salesInvoices.status, 'voided'), isNotNull(journalEntries.id))
    ));
  const bills = await tx.select({
    reversed: journalEntries.entryDate, id: supplierBills.id, journalEntryId: supplierBills.journalEntryId, totalMinor: supplierBills.totalMinor,
  }).from(supplierBills)
    .leftJoin(journalEntries, and(eq(journalEntries.id, supplierBills.voidedByJournalId), eq(journalEntries.organizationId, org)))
    .where(and(
      eq(supplierBills.organizationId, org), eq(supplierBills.docType, 'VI'), eq(supplierBills.id, included),
      or(ne(supplierBills.status, 'voided'), isNotNull(journalEntries.id))
    ));
  const allSlices = await tx.select().from(invoiceUnitSlices).where(and(
    eq(invoiceUnitSlices.organizationId, org), eq(invoiceUnitSlices.documentId, included)
  ));
  const siDocs = invoices.filter((doc) => doc.docType === 'SI');
  const scDocs = invoices.filter((doc) => doc.docType === 'SC');
  const scDocIds = new Set(scDocs.map((doc) => doc.id));
  const invLines = scDocIds.size ? await tx.select({
    invoiceId: salesInvoiceLines.invoiceId, businessUnitId: salesInvoiceLines.businessUnitId, lineTotalMinor: salesInvoiceLines.lineTotalMinor,
  }).from(salesInvoiceLines).where(and(
    eq(salesInvoiceLines.organizationId, org), sql`${salesInvoiceLines.invoiceId} = ANY(${sql.param([...scDocIds])}::uuid[])`
  )) : [];
  const scSliceTotals = new Map<string, UnitSliceSummary>();

  for (const line of invLines) {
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

  function through(date: string | undefined, opening: boolean) {
    const before = (value: string) => !date || value < date || (!opening && value === date);
    const active = (item: { reversed: string | null }) => !item.reversed || !before(item.reversed);
    const scoped = allocations.filter(a => before(a.applied) && active(a));

    return [
      ...buildLinksForDocuments({
        docs: siDocs.filter(active), slices: allSlices.filter(s => s.documentType === 'SI'),
        allocations: scoped, allowedTypes: new Set(['SR', 'CN_AR']),
      }),
      ...buildLinksForDocuments({
        docs: scDocs.filter(active), slices: [...scSliceTotals.values()],
        allocations: scoped, allowedTypes: new Set(['RSR_SC']),
      }),
      ...buildLinksForDocuments({
        docs: bills.filter(active), slices: allSlices.filter(s => s.documentType === 'VI'),
        allocations: scoped, allowedTypes: new Set(['VP', 'CN_AP']),
      }),
    ];
  }

  const closing = through(options?.toDate, false);

  if (!options?.fromDate) {
    return closing;
  }

  const links = new Map(closing.map(link => [link.journalEntryId, link]));

  for (const opening of through(options.fromDate, true)) {
    const id = opening.journalEntryId;
    const end = links.get(id) ?? { journalEntryId: id, totalMinor: opening.totalMinor, settledMinor: 0n };

    links.set(id, { ...end, opening });
  }

  return [...links.values()];
}
