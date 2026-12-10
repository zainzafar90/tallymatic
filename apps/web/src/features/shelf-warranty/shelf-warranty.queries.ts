import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  fetchShelfWarranty,
  postSettleQuarantineLot,
  postSettleSupplierRma,
  type ClaimsPageParams,
} from './shelf-warranty.api';

export function useShelfWarranty(params: ClaimsPageParams) {
  return useQuery({
    queryKey: [...queryKeys.shelfWarranty, params],
    queryFn: ({ signal }) => fetchShelfWarranty(params, signal),
    placeholderData: keepPreviousData,
  });
}

export function useSettleSupplierRma() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: postSettleSupplierRma,
    onSuccess: () => {
      invalidateLedgerQueries(queryClient);
    },
  });
}

export function useSettleQuarantineLot() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: postSettleQuarantineLot,
    onSuccess: () => {
      invalidateLedgerQueries(queryClient);
    },
  });
}
