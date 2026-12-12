import { useQuery, type QueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import { ApiHttpError, requestJson } from '../../app/http-client';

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
  totalMinor: string;
  divisions: Array<{ businessUnitId: string; businessUnitName: string; amount: number }>;
  lines: Array<{
    productId: string;
    productName: string;
    businessUnitId: string;
    businessUnitName: string;
    qty: number;
    unitPrice: number;
    priceSource: 'manual' | 'price_list' | 'catalog';
    requiredUnitPriceMinor?: string;
    belowPurchaseCost?: boolean;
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

interface InvoicePreviewRequest {
  customerId: string;
  priceListId?: string | null;
  invoiceDate?: string;
  inlineReceiptAmountMajor?: string;
  lines: InvoicePreviewLineInput[];
}

export type PreviewState =
  | { status: 'empty' | 'loading'; data?: undefined }
  | { status: 'error'; data?: undefined; error: unknown; retry: () => void }
  | { status: 'ready' | 'restricted'; data: InvoicePreviewResponse };

export function refreshInvoicePreviewOnConflict(client: QueryClient, error: unknown) {
  return error instanceof ApiHttpError && error.status === 409
    ? client.invalidateQueries({ queryKey: queryKeys.invoicePreviewRoot })
    : undefined;
}

export function useInvoicePreview({ enabled = true, ...payload }: InvoicePreviewRequest & { enabled?: boolean }): PreviewState {
  const canRun = enabled && Boolean(payload.customerId) && payload.lines.length > 0;
  const query = useQuery({
    queryKey: [...queryKeys.invoicePreviewRoot, payload],
    queryFn: ({ signal }) => requestJson<InvoicePreviewResponse>('/api/sales/invoices/preview', {
      method: 'POST', body: JSON.stringify(payload), signal,
    }),
    enabled: canRun,
    staleTime: 0,
    retry: false,
  });

  if (!canRun) {
    return { status: 'empty' };
  }

  if (query.fetchStatus !== 'idle' || query.isPending) {
    return { status: 'loading' };
  }

  if (query.isError || !query.data?.totalMinor) {
    return { status: 'error', error: query.error, retry: () => void query.refetch() };
  }

  const restricted = query.data.lines.some(line => line.requiredUnitPriceMinor !== undefined);

  return { status: restricted ? 'restricted' : 'ready', data: query.data };
}
