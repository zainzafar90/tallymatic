import { and, eq, gte, lte } from 'drizzle-orm';
import type { CashBasisSettlementLink, UnitCashSettlementRatio } from '@tallymatic/accounting-core';
import {
  invoiceUnitSlices,
  receiptUnitAllocations,
  salesInvoices,
  salesReceipts,
  type TallymaticTx,
} from '@tallymatic/db';
import type { MinorUnits } from '@tallymatic/shared';

export async function buildCashSettlementLinksTx(
  tx: TallymaticTx,
  options?: { fromDate?: string; toDate?: string }
): Promise<CashBasisSettlementLink[]> {
  const invoices = await tx.select().from(salesInvoices);
  const slices = await tx
    .select()
    .from(invoiceUnitSlices)
    .where(eq(invoiceUnitSlices.documentType, 'SI'));

  const receiptFilters = [];

  if (options?.fromDate) {
    receiptFilters.push(gte(salesReceipts.receiptDate, options.fromDate));
  }

  if (options?.toDate) {
    receiptFilters.push(lte(salesReceipts.receiptDate, options.toDate));
  }

  const receipts =
    receiptFilters.length > 0
      ? await tx.select().from(salesReceipts).where(and(...receiptFilters))
      : await tx.select().from(salesReceipts);
  const validReceiptIds = new Set(receipts.map((rec) => rec.id));
  const allocations = await tx.select().from(receiptUnitAllocations);

  const paidByInvoiceUnit = new Map<string, Map<string, MinorUnits>>();
  const paidByInvoice = new Map<string, MinorUnits>();

  for (const alloc of allocations) {
    if (!validReceiptIds.has(alloc.settlementId)) {
      continue;
    }

    const unitMap = paidByInvoiceUnit.get(alloc.documentId) ?? new Map<string, MinorUnits>();

    unitMap.set(alloc.businessUnitId, (unitMap.get(alloc.businessUnitId) ?? 0n) + alloc.allocatedAmountMinor);
    paidByInvoiceUnit.set(alloc.documentId, unitMap);
    paidByInvoice.set(alloc.documentId, (paidByInvoice.get(alloc.documentId) ?? 0n) + alloc.allocatedAmountMinor);
  }

  const slicesByInvoice = new Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>();

  for (const slice of slices) {
    const list = slicesByInvoice.get(slice.documentId) ?? [];

    list.push(slice);
    slicesByInvoice.set(slice.documentId, list);
  }

  const links: CashBasisSettlementLink[] = [];

  for (const inv of invoices) {
    if (!inv.journalEntryId || inv.totalMinor <= 0n) {
      continue;
    }

    const settledMinor = paidByInvoice.get(inv.id) ?? 0n;

    if (settledMinor <= 0n) {
      continue;
    }

    const unitMap = paidByInvoiceUnit.get(inv.id) ?? new Map<string, MinorUnits>();
    const invSlices = slicesByInvoice.get(inv.id) ?? [];
    const byBusinessUnit: Record<string, UnitCashSettlementRatio> = {};

    for (const slice of invSlices) {
      byBusinessUnit[slice.businessUnitId] = {
        settledMinor: unitMap.get(slice.businessUnitId) ?? 0n,
        totalMinor: slice.originalAmountMinor,
      };
    }

    links.push({
      journalEntryId: inv.journalEntryId,
      settledMinor,
      totalMinor: inv.totalMinor,
      byBusinessUnit,
    });
  }

  return links;
}
