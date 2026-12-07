import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import {
  fetchStockAdjustments,
  fetchWarehousesOverview,
  patchWarehouse,
  postProductUom,
  postStockAdjustment,
  postStockTransfer,
  postUom,
  postWarehouse,
} from './warehouses.api';

export function useWarehousesOverview() {
  return useQuery({ queryKey: queryKeys.warehousesOverview, queryFn: fetchWarehousesOverview });
}

export function useStockAdjustments() {
  return useQuery({ queryKey: [...queryKeys.warehousesOverview, 'adjustments'], queryFn: fetchStockAdjustments });
}

export function useWarehouseMutations() {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.warehousesOverview });
    void qc.invalidateQueries({ queryKey: queryKeys.shelfWarranty });
    void qc.invalidateQueries({ queryKey: queryKeys.masters });
    void qc.invalidateQueries({ queryKey: queryKeys.khata });
  };

  return {
    createWarehouse: useMutation({ mutationFn: postWarehouse, onSuccess: invalidate }),
    updateWarehouse: useMutation({
      mutationFn: (vars: { id: string; payload: Record<string, unknown> }) => patchWarehouse(vars.id, vars.payload),
      onSuccess: invalidate,
    }),
    adjustStock: useMutation({ mutationFn: postStockAdjustment, onSuccess: invalidate }),
    transferStock: useMutation({ mutationFn: postStockTransfer, onSuccess: invalidate }),
    createUom: useMutation({ mutationFn: postUom, onSuccess: invalidate }),
    upsertProductUom: useMutation({
      mutationFn: (vars: { productId: string; payload: Record<string, unknown> }) =>
        postProductUom(vars.productId, vars.payload),
      onSuccess: invalidate,
    }),
  };
}
