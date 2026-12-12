import type { SavedDocumentDraft } from '@tezaccount/shared';
import { todayPktIsoDate } from '../../app/format-date';
import { fetchMastersSearch, type SearchPartyHit, type SearchProductHit } from '../masters/masters-search.api';
import { emptyReceipt } from './inline-receipt-rows';

export async function restoreInvoiceDraft({ payload, template }: SavedDocumentDraft) {
  if (payload.kind !== 'invoice') {
    throw new Error('Invoice draft required');
  }

  const ids = [...new Set(payload.lines.map(line => line.productId).filter(Boolean))];
  const batches: Array<Promise<SearchProductHit[]>> = [];

  for (let i = 0; i < ids.length; i += 50) {
    batches.push(fetchMastersSearch<SearchProductHit>('products', '', 50, 0, { ids: ids.slice(i, i + 50) }).then(res => res.items));
  }

  const [party, rows] = await Promise.all([
    payload.customerId ? fetchMastersSearch<SearchPartyHit>('customers', '', 1, 0, { ids: [payload.customerId] }) : undefined,
    Promise.all(batches),
  ]);

  return {
    ...payload,
    hdr: template ? { ...payload.hdr, invoiceDate: todayPktIsoDate() } : payload.hdr,
    receipts: payload.receipts.length ? payload.receipts : [emptyReceipt()],
    selectedCustomer: party?.items[0] ?? null,
    selectedProducts: new Map(rows.flat().map(item => [item.id, item])),
  };
}
