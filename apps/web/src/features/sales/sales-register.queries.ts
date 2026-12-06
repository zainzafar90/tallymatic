import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import { postTranchePayment, type RecordTranchePayload } from '../khata/khata.api';
import {
  createBatchSalesInvoices,
  createFullSalesInvoice,
  fetchSalesInvoiceDetail,
  fetchSalesRegister,
  type CreateFullSalesInvoicePayload,
} from './sales-register.api';

export function useRecordReceiptMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (payload: RecordTranchePayload) => postTranchePayment(payload),
    onSuccess: () => {
      invalidateLedgerQueries(qc);
    },
  });
}

export function useSalesRegister() {
  return useQuery({
    queryKey: queryKeys.salesRegister,
    queryFn: fetchSalesRegister,
  });
}

export function useSalesInvoiceDetail(invoiceId: string | null) {
  return useQuery({
    queryKey: queryKeys.salesInvoiceDetail(invoiceId ?? ''),
    queryFn: () => fetchSalesInvoiceDetail(invoiceId ?? ''),
    enabled: Boolean(invoiceId),
  });
}

export function useCreateFullInvoiceMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (payload: CreateFullSalesInvoicePayload) => createFullSalesInvoice(payload),
    onSuccess: () => {
      invalidateLedgerQueries(qc);
    },
  });
}

export function useBatchInvoicesMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (payload: Parameters<typeof createBatchSalesInvoices>[0]) => createBatchSalesInvoices(payload),
    onSuccess: () => {
      invalidateLedgerQueries(qc);
    },
  });
}
