import { and, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import { journalEntries, salesInvoices, supplierBills, type TezAccountTx } from '@tezaccount/db';
import { DomainError } from '../../infra/errors.js';

async function unpostedTargetsTx(tx: TezAccountTx, type: 'SI' | 'VI', documentIds: string[], date: string) {
  const document = type === 'SI' ? salesInvoices : supplierBills;
  const issued = type === 'SI' ? salesInvoices.invoiceDate : supplierBills.billDate;

  return tx.select({ id: document.id, origin: document.origin }).from(document)
    .leftJoin(journalEntries, and(eq(document.journalEntryId, journalEntries.id), eq(journalEntries.status, 'posted')))
    .where(and(inArray(document.id, documentIds), or(
      gt(issued, date), gt(journalEntries.entryDate, date),
      and(eq(document.origin, 'opening_balance'), isNull(journalEntries.id))
    )));
}

export async function eligibleTargetsTx<T extends { invoiceId: string }>(
  tx: TezAccountTx, type: 'SI' | 'VI', documents: T[], date: string
) {
  if (!documents.length) {
    return documents;
  }

  const blocked = await unpostedTargetsTx(tx, type, documents.map(doc => doc.invoiceId), date);
  const ids = new Set(blocked.map(doc => doc.id));

  return documents.filter(doc => !ids.has(doc.invoiceId));
}

export async function assertOpeningDatesTx(tx: TezAccountTx, type: 'SI' | 'VI', documentIds: string[], date: string) {
  const [blocked] = await unpostedTargetsTx(tx, type, documentIds, date);

  if (blocked?.origin === 'opening_balance') {
    throw new DomainError('Settlement requires an opening balance posted by that date', 400, 'SETTLEMENT_BEFORE_OPENING');
  }

  if (blocked) {
    throw new DomainError('Settlement cannot precede the linked document', 400, 'SETTLEMENT_BEFORE_DOCUMENT');
  }
}
