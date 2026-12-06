import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchShelfWarranty, postSettleSupplierRma } from './shelf-warranty.api';

export function useShelfWarranty() {
  return useQuery({
    queryKey: ['shelf-warranty'],
    queryFn: fetchShelfWarranty,
  });
}

export function useSettleSupplierRma() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: postSettleSupplierRma,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shelf-warranty'] });
      queryClient.invalidateQueries({ queryKey: ['accounting'] });
      queryClient.invalidateQueries({ queryKey: ['khata'] });
    },
  });
}
