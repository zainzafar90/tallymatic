import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import {
  assignPriceListCustomersApi,
  createPriceListApi,
  fetchPriceListCustomers,
  fetchPriceListOptions,
  fetchPriceListProducts,
  fetchPriceListsOverview,
  removePriceListRateApi,
  savePriceListRatesApi,
  updatePriceListApi,
} from './price-lists.api';

function usePriceListInvalidator() {
  const qc = useQueryClient();

  return () => {
    void qc.invalidateQueries({ queryKey: queryKeys.masters });
    void qc.invalidateQueries({ queryKey: queryKeys.salesRegister });
    void qc.invalidateQueries({ queryKey: ['pos-customer-prices'] });

    return qc.invalidateQueries({ queryKey: queryKeys.priceLists });
  };
}

export function usePriceListsOverview(filter: Record<string, string>, selectedId: string) {
  const params = new URLSearchParams(filter);

  if (selectedId) {
    params.set('selectedId', selectedId);
  }

  const query = params.toString();

  return useQuery({
    queryKey: [...queryKeys.priceLists, 'overview', query],
    queryFn: () => fetchPriceListsOverview(query),
    placeholderData: keepPreviousData,
  });
}

export function usePriceListOptions() {
  return useQuery({
    queryKey: [...queryKeys.priceLists, 'options'],
    queryFn: fetchPriceListOptions,
  });
}

export function usePriceListProducts(id: string, filter: Record<string, string>, customOnly: boolean) {
  const query = new URLSearchParams({ ...filter, customOnly: customOnly ? '1' : '0' }).toString();

  return useQuery({
    queryKey: [...queryKeys.priceLists, id, 'products', query],
    queryFn: () => fetchPriceListProducts(id, query),
    placeholderData: (previous, last) => last?.queryKey[1] === id ? previous : undefined,
  });
}

export function usePriceListCustomers(id: string, filter: Record<string, string>) {
  const query = new URLSearchParams(filter).toString();

  return useQuery({
    queryKey: [...queryKeys.priceLists, id, 'customers', query],
    queryFn: () => fetchPriceListCustomers(id, query),
    placeholderData: (previous, last) => last?.queryKey[1] === id ? previous : undefined,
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
    mutationFn: (p: { id: string; customerId: string; assigned: boolean }) => assignPriceListCustomersApi(p.id, p.customerId, p.assigned),
    onSuccess: usePriceListInvalidator(),
  });
}
