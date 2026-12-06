import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import {
  assignPriceListCustomersApi,
  createPriceListApi,
  fetchPriceListsOverview,
  savePriceListRatesApi,
} from './price-lists.api';

export function usePriceListsOverview() {
  return useQuery({
    queryKey: queryKeys.priceLists,
    queryFn: fetchPriceListsOverview,
  });
}

export function useCreatePriceListMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: createPriceListApi,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.priceLists });
    },
  });
}

export function useSavePriceListRatesMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (p: {
      id: string;
      items: Array<{ productId: string; customPriceMajor: string | number; overrideDiscounts: boolean }>;
    }) => savePriceListRatesApi(p.id, p.items),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.priceLists });
    },
  });
}

export function useAssignPriceListCustomersMutation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (p: { id: string; customerIds: string[] }) => assignPriceListCustomersApi(p.id, p.customerIds),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.priceLists });
    },
  });
}
