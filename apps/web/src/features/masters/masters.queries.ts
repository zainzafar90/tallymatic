import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  createBusinessUnitMaster,
  createCustomerMaster,
  createProductMaster,
  createSupplierMaster,
  fetchMastersOverview,
  toggleMasterStatus,
} from './masters.api';

export function useMastersOverview() {
  return useQuery({
    queryKey: queryKeys.masters,
    queryFn: fetchMastersOverview,
  });
}

export function useCreateCustomerMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: createCustomerMaster,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.masters });
      invalidateLedgerQueries(queryClient);
    },
  });
}

export function useCreateSupplierMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: createSupplierMaster,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.masters });
      invalidateLedgerQueries(queryClient);
    },
  });
}

export function useCreateProductMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: createProductMaster,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.masters });
      invalidateLedgerQueries(queryClient);
    },
  });
}

export function useCreateBusinessUnitMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: createBusinessUnitMaster,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.masters });
      invalidateLedgerQueries(queryClient);
    },
  });
}

export function useToggleMasterStatusMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (args: {
      entity: 'customers' | 'suppliers' | 'products' | 'business-units';
      id: string;
      status: 'active' | 'inactive';
    }) => toggleMasterStatus(args.entity, args.id, args.status),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.masters });
      invalidateLedgerQueries(queryClient);
    },
  });
}
