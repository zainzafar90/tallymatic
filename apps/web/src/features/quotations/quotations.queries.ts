import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  approveQuotationToInvoice,
  createPipelineDocument,
  fetchQuotationDetail,
  fetchQuotations,
  runQuotationStatusAction,
  updateQuotation,
  type QuotationsFilterParams,
} from './quotations.api';

export function useQuotationsList(params: QuotationsFilterParams) {
  return useQuery({
    queryKey: [
      'quotations',
      params.limit ?? 50,
      params.offset ?? 0,
      params.q ?? '',
      params.customerId ?? '',
      (params.customerIds ?? []).join(','),
      params.status ?? 'all',
      params.dateFrom ?? '',
      params.dateTo ?? '',
    ] as const,
    queryFn: ({ signal }) => fetchQuotations(params, signal),
    placeholderData: keepPreviousData,
  });
}

export function useQuotationDetail(quoteId: string | null) {
  return useQuery({
    queryKey: ['quotation-detail', quoteId ?? ''] as const,
    queryFn: ({ signal }) => fetchQuotationDetail(quoteId ?? '', signal),
    enabled: Boolean(quoteId),
  });
}

export function useCreatePipelineDocMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: createPipelineDocument,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['quotations'] });
      void qc.invalidateQueries({ queryKey: queryKeys.salesPipeline });
    },
  });
}

export function useUpdateQuotationMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (vars: { quoteId: string; payload: Parameters<typeof updateQuotation>[1] }) =>
      updateQuotation(vars.quoteId, vars.payload),
    onSuccess: (_, vars) => {
      void qc.invalidateQueries({ queryKey: ['quotations'] });
      void qc.invalidateQueries({ queryKey: ['quotation-detail', vars.quoteId] });
      void qc.invalidateQueries({ queryKey: queryKeys.salesPipeline });
    },
  });
}

export function useApproveQuotationMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (vars: { quoteId: string; payload: Parameters<typeof approveQuotationToInvoice>[1] }) =>
      approveQuotationToInvoice(vars.quoteId, vars.payload),
    onSuccess: (_, vars) => {
      void qc.invalidateQueries({ queryKey: ['quotations'] });
      void qc.invalidateQueries({ queryKey: ['quotation-detail', vars.quoteId] });
      void qc.invalidateQueries({ queryKey: queryKeys.salesPipeline });
      void qc.invalidateQueries({ queryKey: queryKeys.salesRegister });
      void qc.invalidateQueries({ queryKey: ['sales-receipts'] });
      invalidateLedgerQueries(qc);
    },
  });
}

export function useQuotationActionMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (vars: { quoteId: string; action: 'reject' | 'reopen' | 'convert' }) =>
      runQuotationStatusAction(vars.quoteId, vars.action),
    onSuccess: (_, vars) => {
      void qc.invalidateQueries({ queryKey: ['quotations'] });
      void qc.invalidateQueries({ queryKey: ['quotation-detail', vars.quoteId] });
      void qc.invalidateQueries({ queryKey: queryKeys.salesPipeline });
    },
  });
}
