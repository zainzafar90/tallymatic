import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import { fetchShelfWarranty, postSettleSupplierRma } from './shelf-warranty.api';

export function useShelfWarranty() {
  return useQuery({
    queryKey: queryKeys.shelfWarranty,
    queryFn: fetchShelfWarranty,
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
