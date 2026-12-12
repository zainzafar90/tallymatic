import { useRef, useState } from 'react';
import type { SavedDocumentDraft } from '@tezaccount/shared';
import { todayPktIsoDate } from '../../app/format-date';
import type { SearchPartyHit, SearchProductHit } from '../masters/masters-search.api';
import { emptyReceipt } from './inline-receipt-rows';
import type { PostedInvoice } from './invoice-post-save';
import { restoreInvoiceDraft } from './restore-invoice-draft';
import { createEmptySalesLine, type SalesDraftLine } from './sales-lines/sales-line-draft.reducer';
import type { SalesInvoiceDetailResponse } from './sales-register.api';
import type { Settlement } from './settlement-plan';
import { useInvoiceCopyPrefill } from './use-invoice-copy-prefill';
import { useInvoiceQuickCreate } from './use-invoice-quick-create';
import { useDocumentDraft } from '../drafts/use-document-draft';

const EMPTY_HDR = () => ({ invoiceDate: todayPktIsoDate(), dueDate: '', reference: '', salespersonId: '', notes: '', priceListId: '' });

export function useInvoiceForm(initialCustomerId?: string, copy?: SalesInvoiceDetailResponse) {
  const [customerId, setCustomerId] = useState(initialCustomerId ?? '');
  const [selectedCustomer, setSelectedCustomer] = useState<SearchPartyHit | null>(null);
  const [selectedProducts, setSelectedProducts] = useState<Map<string, SearchProductHit>>(() => new Map());
  const [hdr, setHdr] = useState(EMPTY_HDR);
  const [lines, setLines] = useState<SalesDraftLine[]>([createEmptySalesLine('l-1')]);
  const [settlementChoice, setSettlementChoice] = useState<Settlement | null>(null);
  const [receipts, setReceipts] = useState(() => [emptyReceipt()]);
  const [moreOpen, setMoreOpen] = useState(false);
  const [overrideCreditLimit, setOverrideCreditLimit] = useState(false);
  const [posted, setPosted] = useState<PostedInvoice | null>(null);
  const quick = useInvoiceQuickCreate();
  const idemKeyRef = useRef(crypto.randomUUID());
  const drafts = useDocumentDraft();

  useInvoiceCopyPrefill(copy, { setCustomerId, setHdr, setLines, setSelectedProducts });

  async function restore(row: SavedDocumentDraft) {
    const saved = await restoreInvoiceDraft(row);

    idemKeyRef.current = crypto.randomUUID();
    setCustomerId(saved.customerId);
    setSelectedCustomer(saved.selectedCustomer);
    setSelectedProducts(saved.selectedProducts);
    setHdr(saved.hdr);
    setLines(saved.lines);
    setSettlementChoice(saved.settlement);
    setReceipts(saved.receipts);
    setMoreOpen(true);
    setOverrideCreditLimit(false);
  }

  function resetForm(keepParty: boolean) {
    idemKeyRef.current = crypto.randomUUID();
    setLines([createEmptySalesLine(`l-${Date.now()}`)]);
    setHdr((h) => ({ ...EMPTY_HDR(), invoiceDate: keepParty ? h.invoiceDate : todayPktIsoDate() }));
    setReceipts([emptyReceipt()]);
    setOverrideCreditLimit(false);
    setPosted(null);
    drafts.reset();

    if (!keepParty) {
      setCustomerId('');
      setSelectedCustomer(null);
      setSettlementChoice(null);
    }
  }

  function handleCustomerChange(id: string, hit?: SearchPartyHit) {
    setCustomerId(id);
    setSelectedCustomer(hit ?? null);
    setOverrideCreditLimit(false);
    idemKeyRef.current = crypto.randomUUID();
  }

  function handleSelectProduct(idx: number, productId: string, hit?: SearchProductHit) {
    if (hit) {
      setSelectedProducts((prev) => new Map(prev).set(productId, hit));
    }

    setLines((p) => p.map((r, i) => (i === idx ? { ...r, productId, lotId: '' } : r)));
  }

  return {
    customerId, selectedCustomer, selectedProducts, hdr, setHdr, lines, setLines, settlementChoice, setSettlementChoice,
    receipts, setReceipts, moreOpen, setMoreOpen, overrideCreditLimit, setOverrideCreditLimit, posted, setPosted, quick,
    idemKeyRef, drafts, resetForm, restore, handleCustomerChange, handleSelectProduct,
  };
}
