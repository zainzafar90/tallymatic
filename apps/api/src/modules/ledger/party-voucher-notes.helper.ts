import { and, eq, inArray } from 'drizzle-orm';
import {
  salesInvoices,
  salesReceipts,
  supplierBills,
  supplierPayments,
  type TezAccountTx,
} from '@tezaccount/db';

interface VoucherMetadata {
  notes: string;
  origin?: string;
}

export async function loadPartyVoucherMetadataTx(
  tx: TezAccountTx,
  organizationId: string,
  partyType: 'customer' | 'supplier',
  journalIds: string[]
) {
  const byJournal = new Map<string, VoucherMetadata>();

  if (journalIds.length === 0) {
    return byJournal;
  }

  const docs = partyType === 'customer' ? salesInvoices : supplierBills;
  const payments = partyType === 'customer' ? salesReceipts : supplierPayments;
  const rows = await tx
    .select({ journalId: docs.journalEntryId, notes: docs.notes, origin: docs.origin })
    .from(docs)
    .where(and(eq(docs.organizationId, organizationId), inArray(docs.journalEntryId, journalIds)));
  const settlements = await tx
    .select({ journalId: payments.journalEntryId, notes: payments.notes })
    .from(payments)
    .where(and(eq(payments.organizationId, organizationId), inArray(payments.journalEntryId, journalIds)));

  for (const row of rows) {
    if (row.journalId) {
      byJournal.set(row.journalId, { origin: row.origin, notes: row.notes?.trim() ?? '' });
    }
  }

  for (const row of settlements) {
    if (row.journalId && row.notes) {
      byJournal.set(row.journalId, { ...byJournal.get(row.journalId), notes: row.notes.trim() });
    }
  }

  return byJournal;
}
