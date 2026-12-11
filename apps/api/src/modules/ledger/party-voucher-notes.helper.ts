import { and, eq, inArray } from 'drizzle-orm';
import {
  salesInvoices,
  salesReceipts,
  supplierBills,
  supplierPayments,
  type TezAccountTx,
} from '@tezaccount/db';

export async function loadPartyVoucherNotesTx(
  tx: TezAccountTx,
  organizationId: string,
  partyType: 'customer' | 'supplier',
  journalIds: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();

  if (journalIds.length === 0) {
    return map;
  }

  if (partyType === 'customer') {
    const [invs, rcps] = await Promise.all([
      tx
        .select({ journalEntryId: salesInvoices.journalEntryId, notes: salesInvoices.notes })
        .from(salesInvoices)
        .where(and(eq(salesInvoices.organizationId, organizationId), inArray(salesInvoices.journalEntryId, journalIds))),
      tx
        .select({ journalEntryId: salesReceipts.journalEntryId, notes: salesReceipts.notes })
        .from(salesReceipts)
        .where(and(eq(salesReceipts.organizationId, organizationId), inArray(salesReceipts.journalEntryId, journalIds))),
    ]);

    for (const r of [...invs, ...rcps]) {
      const note = (r.notes ?? '').trim();

      if (r.journalEntryId && note) {
        map.set(r.journalEntryId, note);
      }
    }

    return map;
  }

  const [bills, pays] = await Promise.all([
    tx
      .select({ journalEntryId: supplierBills.journalEntryId, notes: supplierBills.notes })
      .from(supplierBills)
      .where(and(eq(supplierBills.organizationId, organizationId), inArray(supplierBills.journalEntryId, journalIds))),
    tx
      .select({ journalEntryId: supplierPayments.journalEntryId, notes: supplierPayments.notes })
      .from(supplierPayments)
      .where(and(eq(supplierPayments.organizationId, organizationId), inArray(supplierPayments.journalEntryId, journalIds))),
  ]);

  for (const r of [...bills, ...pays]) {
    const note = (r.notes ?? '').trim();

    if (r.journalEntryId && note) {
      map.set(r.journalEntryId, note);
    }
  }

  return map;
}
