import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  fetchPurchasesOverview,
  postSupplierBill,
  postSupplierPayment,
  type PurchasesOverviewParams,
} from './purchases.api';

export function usePurchasesOverview(params?: PurchasesOverviewParams, enabled = true) {
  return useQuery({
    queryKey: params
      ? [
          ...queryKeys.purchases, params.limit ?? 0, params.offset ?? 0, params.slim ? 1 : 0,
          params.tab ?? '', params.q ?? '', params.supplierId ?? '', params.statusFilter ?? '',
          params.paymentMode ?? '', params.dateFrom ?? '', params.dateTo ?? '',
          params.sortBy ?? '', params.sortDir ?? '',
        ]
      : queryKeys.purchases,
    queryFn: ({ signal }) => fetchPurchasesOverview(params, signal),
    enabled,
    placeholderData: (prev) => prev,
  });
}

export function useCreateSupplierBillMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: postSupplierBill,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.purchases });
      invalidateLedgerQueries(queryClient);
    },
  });
}

export function useRecordSupplierPaymentMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: postSupplierPayment,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.purchases });
      invalidateLedgerQueries(queryClient);
    },
  });
}
