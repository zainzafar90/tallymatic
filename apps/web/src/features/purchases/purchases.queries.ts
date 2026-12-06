import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  fetchPurchasesOverview,
  postSupplierBill,
  postSupplierPayment,
} from './purchases.api';

export function usePurchasesOverview() {
  return useQuery({
    queryKey: queryKeys.purchases,
    queryFn: fetchPurchasesOverview,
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
