import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchMastersSearch, type SearchProductHit } from '../masters/masters-search.api';
import type { SalesDraftLine } from './sales-lines/sales-line-draft.reducer';
import type { SalesInvoiceDetailResponse } from './sales-register.api';

export interface InvoiceCopySetters {
  setCustomerId: (id: string) => void;
  setHdr: Dispatch<SetStateAction<{ invoiceDate: string; dueDate: string; reference: string; salespersonId: string; notes: string; priceListId: string }>>;
  setLines: (lines: SalesDraftLine[]) => void;
  setSelectedProducts: Dispatch<SetStateAction<Map<string, SearchProductHit>>>;
}

export function useInvoiceCopyPrefill(detail: SalesInvoiceDetailResponse | undefined, setters: InvoiceCopySetters): void {
  const { t } = useTranslation('sales');
  const prefilledRef = useRef(false);
  const { setCustomerId, setHdr, setLines, setSelectedProducts } = setters;

  useEffect(() => {
    if (!detail || prefilledRef.current) {
      return;
    }

    prefilledRef.current = true;
    setCustomerId(detail.customer.id);
    setHdr((h) => ({
      ...h,
      reference: t('newInvoice.copyOf', { number: detail.invoice.invoiceNumber }),
      notes: detail.invoice.notes || '',
      priceListId: detail.invoice.priceListId ?? '',
    }));

    if (detail.lines.length === 0) {
      return;
    }

    setLines(detail.lines.map((l, idx) => ({
      key: `copy-${idx}-${l.id}`, productId: l.productId, lotId: '', businessUnitId: '',
      qty: String(l.qty), unitPrice: String(l.unitPrice), discountPct: '', taxRatePct: '0',
    })));
    const copyIds = [...new Set(detail.lines.map((l) => l.productId))];

    void fetchMastersSearch<SearchProductHit>('products', '', 50, 0, { ids: copyIds })
      .then((res) => setSelectedProducts((prev) => new Map([...prev, ...res.items.map((it) => [it.id, it] as const)])))
      .catch(() => undefined);
  }, [detail, t, setCustomerId, setHdr, setLines, setSelectedProducts]);
}
