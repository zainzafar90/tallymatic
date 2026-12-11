import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  postAllocateReceiptAdvance,
  postOffsetSalesCredit,
  postTranchePayment,
  type RecordTranchePayload,
} from '../khata/khata.api';
import {
  fetchCustomerStatement,
  fetchSalesCustomers,
  fetchSalesReceipts,
  type SalesReceiptsQueryParams,
} from './sales-activity.api';
import {
  createBatchSalesInvoices,
  createFullSalesInvoice,
  fetchSalesInvoiceDetail,
  fetchSalesRegister,
  type CreateFullSalesInvoicePayload,
  type SalesRegisterParams,
} from './sales-register.api';

export function useSalesReceipts(params?: SalesReceiptsQueryParams) {
  return useQuery({
    queryKey: params
      ? [
          'sales-receipts', params.limit ?? 0, params.offset ?? 0, params.q ?? '',
          params.paymentMode ?? '', params.dateFrom ?? '', params.dateTo ?? '',
          params.sortBy ?? '', params.sortDir ?? '',
        ]
      : (['sales-receipts'] as const),
    queryFn: ({ signal }) => fetchSalesReceipts(params, signal),
    placeholderData: keepPreviousData,
  });
}

export function useSalesCustomers(params?: SalesReceiptsQueryParams) {
  return useQuery({
    queryKey: ['sales-customers', params?.limit ?? 0, params?.offset ?? 0, params?.q ?? ''] as const,
    queryFn: ({ signal }) => fetchSalesCustomers(params, signal),
    placeholderData: keepPreviousData,
  });
}

export function useCustomerStatement(customerId: string | null, fromDate?: string, toDate?: string, detailed = false) {
  return useQuery({
    queryKey: ['customer-statement', customerId ?? '', fromDate ?? '', toDate ?? '', detailed ? 1 : 0] as const,
    queryFn: ({ signal }) => fetchCustomerStatement(customerId ?? '', fromDate, toDate, detailed, signal),
    enabled: Boolean(customerId),
    placeholderData: keepPreviousData,
  });
}

export function useRecordReceiptMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (payload: RecordTranchePayload) => postTranchePayment(payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['sales-receipts'] });
      void qc.invalidateQueries({ queryKey: ['customer-statement'] });
      invalidateLedgerQueries(qc);
    },
  });
}

export function useSalesRegister(params?: SalesRegisterParams, enabled = true) {
  return useQuery({
    queryKey: params
      ? [
          ...queryKeys.salesRegister, params.limit ?? 0, params.offset ?? 0, params.q ?? '',
          params.slim ? 1 : 0, params.docType ?? '', params.statusFilter ?? '', params.customerId ?? '', params.customerIds?.join(',') ?? '',
          params.dateFrom ?? '', params.dateTo ?? '', params.sortBy ?? '', params.sortDir ?? '',
        ]
      : queryKeys.salesRegister,
    queryFn: ({ signal }) => fetchSalesRegister(params, signal),
    enabled,
    placeholderData: params?.customerId ? undefined : (prev) => prev,
  });
}

export function useSalesInvoiceDetail(invoiceId: string | null) {
  return useQuery({
    queryKey: queryKeys.salesInvoiceDetail(invoiceId ?? ''),
    queryFn: ({ signal }) => fetchSalesInvoiceDetail(invoiceId ?? '', signal),
    enabled: Boolean(invoiceId),
  });
}

export function useCreateFullInvoiceMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (payload: CreateFullSalesInvoicePayload) => createFullSalesInvoice(payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['sales-receipts'] });
      void qc.invalidateQueries({ queryKey: ['customer-statement'] });
      invalidateLedgerQueries(qc);
    },
  });
}

export function useBatchInvoicesMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (payload: Parameters<typeof createBatchSalesInvoices>[0]) => createBatchSalesInvoices(payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['sales-receipts'] });
      void qc.invalidateQueries({ queryKey: ['customer-statement'] });
      invalidateLedgerQueries(qc);
    },
  });
}

export function useAllocateReceiptAdvanceMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (vars: { receiptId: string; payload: Parameters<typeof postAllocateReceiptAdvance>[1] }) =>
      postAllocateReceiptAdvance(vars.receiptId, vars.payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['sales-receipts'] });
      void qc.invalidateQueries({ queryKey: ['customer-statement'] });
      invalidateLedgerQueries(qc);
    },
  });
}

export function useOffsetSalesCreditMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (vars: { creditId: string; payload: Parameters<typeof postOffsetSalesCredit>[1] }) =>
      postOffsetSalesCredit(vars.creditId, vars.payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['customer-statement'] });
      invalidateLedgerQueries(qc);
    },
  });
}
