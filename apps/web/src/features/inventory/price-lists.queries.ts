import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import {
  assignPriceListCustomersApi,
  createPriceListApi,
  fetchPriceListsOverview,
  removePriceListRateApi,
  savePriceListRatesApi,
  updatePriceListApi,
} from './price-lists.api';

function usePriceListInvalidator() {
  const qc = useQueryClient();

  return () => {
    void qc.invalidateQueries({ queryKey: queryKeys.priceLists });
    void qc.invalidateQueries({ queryKey: queryKeys.masters });
    void qc.invalidateQueries({ queryKey: queryKeys.salesRegister });
    void qc.invalidateQueries({ queryKey: ['pos-customer-prices'] });
  };
}

export function usePriceListsOverview() {
  return useQuery({
    queryKey: queryKeys.priceLists,
    queryFn: fetchPriceListsOverview,
  });
}

export function useCreatePriceListMutation() {
  return useMutation({
    mutationFn: createPriceListApi,
    onSuccess: usePriceListInvalidator(),
  });
}

export function useUpdatePriceListMutation() {
  return useMutation({
    mutationFn: (p: {
      id: string;
      payload: { name?: string; description?: string | null; isDefault?: boolean; status?: 'active' | 'inactive' };
    }) => updatePriceListApi(p.id, p.payload),
    onSuccess: usePriceListInvalidator(),
  });
}

export function useSavePriceListRatesMutation() {
  return useMutation({
    mutationFn: (p: {
      id: string;
      items: Array<{ productId: string; customPriceMajor: string | number; overrideDiscounts: boolean }>;
    }) => savePriceListRatesApi(p.id, p.items),
    onSuccess: usePriceListInvalidator(),
  });
}

export function useRemovePriceListRateMutation() {
  return useMutation({
    mutationFn: (p: { id: string; productId: string }) => removePriceListRateApi(p.id, p.productId),
    onSuccess: usePriceListInvalidator(),
  });
}

export function useAssignPriceListCustomersMutation() {
  return useMutation({
    mutationFn: (p: { id: string; customerIds: string[] }) => assignPriceListCustomersApi(p.id, p.customerIds),
    onSuccess: usePriceListInvalidator(),
  });
}
