import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import {
  fetchLabelsPage,
  fetchStockAdjustments,
  fetchTransfersPage,
  fetchWarehousesPage,
  fetchWarehousesOverview,
  patchWarehouse,
  postProductUom,
  postStockAdjustment,
  postStockTransfer,
  postUom,
  postWarehouse,
  type PageParams,
} from './warehouses.api';

export function useWarehousesOverview() {
  return useQuery({ queryKey: queryKeys.warehousesOverview, queryFn: ({ signal }) => fetchWarehousesOverview(signal) });
}

function usePagedInventoryQuery<T>(kind: string, params: PageParams, fetcher: (p: PageParams, signal?: AbortSignal) => Promise<T>) {
  return useQuery({
    queryKey: [...queryKeys.warehousesOverview, kind, params],
    queryFn: ({ signal }) => fetcher(params, signal),
    placeholderData: keepPreviousData,
  });
}

export function useStockAdjustments(params: PageParams) {
  return usePagedInventoryQuery('adjustments', params, fetchStockAdjustments);
}

export function useWarehousesPage(params: PageParams) {
  return usePagedInventoryQuery('locations', params, fetchWarehousesPage);
}

export function useTransfersPage(params: PageParams) {
  return usePagedInventoryQuery('transfers', params, fetchTransfersPage);
}

export function useLabelsPage(params: PageParams) {
  return usePagedInventoryQuery('labels', params, fetchLabelsPage);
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
