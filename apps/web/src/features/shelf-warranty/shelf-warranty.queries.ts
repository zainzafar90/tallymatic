import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import { fetchShelfWarranty, postSettleSupplierRma, type ClaimsPageParams } from './shelf-warranty.api';

export function useShelfWarranty(params: ClaimsPageParams) {
  return useQuery({
    queryKey: [...queryKeys.shelfWarranty, params],
    queryFn: () => fetchShelfWarranty(params),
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
