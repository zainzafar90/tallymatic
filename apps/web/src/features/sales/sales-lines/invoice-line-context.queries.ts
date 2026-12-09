import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../../app/query-keys';
import { requestJson } from '../../../app/http-client';

export interface InvoiceLineContextDto {
  productId: string;
  customerId: string | null;
  lastRate: { unitPrice: number; baseUomCode: string | null; invoiceNumber: string; invoiceDate: string } | null;
  stockByLocation: Array<{ warehouseId: string; name: string; qty: number }>;
}

export function fetchInvoiceLineContext(productId: string, customerId: string): Promise<InvoiceLineContextDto> {
  const qs = new URLSearchParams({ productId });

  if (customerId) {
    qs.set('customerId', customerId);
  }

  return requestJson<InvoiceLineContextDto>(`/api/sales/line-context?${qs.toString()}`);
}

export function useInvoiceLineContext(productId: string, customerId: string) {
  return useQuery({
    queryKey: queryKeys.invoiceLineContext(productId, customerId),
    queryFn: () => fetchInvoiceLineContext(productId, customerId),
    enabled: Boolean(productId),
    staleTime: 30_000,
    retry: false,
  });
}
