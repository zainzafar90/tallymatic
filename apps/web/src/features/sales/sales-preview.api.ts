import { useQuery } from '@tanstack/react-query';
import { requestJson } from '../../app/http-client';

export interface InvoicePreviewLineInput {
  productId: string;
  businessUnitId?: string;
  lotId?: string;
  qty: number;
  unitPriceMajor?: string;
  discountPct?: number;
  taxRatePct?: number;
}

export interface InvoicePreviewResponse {
  customerId: string;
  customerName: string;
  priceListId?: string | null;
  priceListName?: string | null;
  customerBalance: number;
  creditLimit: number;
  projectedExposure: number;
  creditLimitExceeded: boolean;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  divisions: Array<{ businessUnitId: string; businessUnitName: string; amount: number }>;
  lines: Array<{
    productId: string;
    productName: string;
    businessUnitId: string;
    businessUnitName: string;
    qty: number;
    unitPrice: number;
    priceSource: 'manual' | 'price_list' | 'catalog';
    discountPct: number;
    discount: number;
    taxRatePct: number;
    tax: number;
    lineTotal: number;
  }>;
}

export function toPriceListOverride(choice: string): string | null | undefined {
  if (!choice) {
    return undefined;
  }

  if (choice === 'standard') {
    return null;
  }

  return choice;
}

export function fetchInvoicePreview(payload: {
  customerId: string;
  priceListId?: string | null;
  invoiceDate?: string;
  inlineReceiptAmountMajor?: string;
  lines: InvoicePreviewLineInput[];
}): Promise<InvoicePreviewResponse> {
  return requestJson<InvoicePreviewResponse>('/api/sales/invoices/preview', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function useInvoicePreview(params: {
  customerId: string;
  priceListId?: string | null;
  invoiceDate?: string;
  inlineReceiptAmountMajor?: string;
  lines: InvoicePreviewLineInput[];
  enabled?: boolean;
}) {
  const validLines = params.lines.filter((l) => Boolean(l.productId) && l.qty > 0);
  const canRun = (params.enabled ?? true) && Boolean(params.customerId) && validLines.length > 0;
  const fingerprint = JSON.stringify({
    c: params.customerId,
    pl: params.priceListId === undefined ? 'auto' : (params.priceListId ?? 'standard'),
    d: params.invoiceDate,
    r: params.inlineReceiptAmountMajor ?? '',
    l: validLines,
  });

  return useQuery({
    queryKey: ['invoice-preview', fingerprint],
    queryFn: () =>
      fetchInvoicePreview({
        customerId: params.customerId,
        priceListId: params.priceListId,
        invoiceDate: params.invoiceDate,
        inlineReceiptAmountMajor:
          params.inlineReceiptAmountMajor && Number(params.inlineReceiptAmountMajor) > 0
            ? params.inlineReceiptAmountMajor
            : undefined,
        lines: validLines,
      }),
    enabled: canRun,
    staleTime: 10_000,
    retry: false,
    placeholderData: (prev) => prev,
  });
}
