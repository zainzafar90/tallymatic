import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  UpdateBusinessUnitInput,
  UpdateCategoryInput,
  UpdateCustomerInput,
  UpdateProductInput,
  UpdateSupplierInput,
} from '@tezaccount/shared';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  createBusinessUnitMaster,
  createCategoryMaster,
  createCustomerMaster,
  createProductMaster,
  createSupplierMaster,
  fetchCategoryOptions,
  fetchMastersOverview,
  type MastersOverviewParams,
  splitFlatCategories,
  toggleMasterStatus,
  updateBusinessUnitMaster,
  updateCategoryMaster,
  updateCustomerMaster,
  updateProductMaster,
  updateSupplierMaster,
} from './masters.api';

function useMasterInvalidator() {
  const queryClient = useQueryClient();

  return () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.masters });
    void queryClient.invalidateQueries({ queryKey: queryKeys.priceLists });
    void queryClient.invalidateQueries({ queryKey: ['pos-customer-prices'] });
    invalidateLedgerQueries(queryClient);
  };
}

export function useCategoryOptions() {
  return useQuery({
    queryKey: [...queryKeys.masters, 'categories'],
    queryFn: ({ signal }) => fetchCategoryOptions(signal),
  });
}

export function useMastersOverview(params?: MastersOverviewParams, enabled = true) {
  return useQuery({
    queryKey: params ? [...queryKeys.masters, params] : queryKeys.masters,
    queryFn: ({ signal }) => fetchMastersOverview(params, signal),
    enabled,
    gcTime: params?.slim ? 0 : undefined,
    placeholderData: params?.slim ? undefined : (prev) => prev,
  });
}

export function useCreateCustomerMutation() {
  return useMutation({ mutationFn: createCustomerMaster, onSuccess: useMasterInvalidator() });
}

export function useUpdateCustomerMutation() {
  return useMutation({
    mutationFn: (vars: { id: string; payload: UpdateCustomerInput }) => updateCustomerMaster(vars.id, vars.payload),
    onSuccess: useMasterInvalidator(),
  });
}

export function useCreateSupplierMutation() {
  return useMutation({ mutationFn: createSupplierMaster, onSuccess: useMasterInvalidator() });
}

export function useUpdateSupplierMutation() {
  return useMutation({
    mutationFn: (vars: { id: string; payload: UpdateSupplierInput }) => updateSupplierMaster(vars.id, vars.payload),
    onSuccess: useMasterInvalidator(),
  });
}

export function useCreateProductMutation() {
  return useMutation({ mutationFn: createProductMaster, onSuccess: useMasterInvalidator() });
}

export function useUpdateProductMutation() {
  return useMutation({
    mutationFn: (vars: { id: string; payload: UpdateProductInput }) => updateProductMaster(vars.id, vars.payload),
    onSuccess: useMasterInvalidator(),
  });
}

export function useCreateBusinessUnitMutation() {
  return useMutation({ mutationFn: createBusinessUnitMaster, onSuccess: useMasterInvalidator() });
}

export function useUpdateBusinessUnitMutation() {
  return useMutation({
    mutationFn: (vars: { id: string; payload: UpdateBusinessUnitInput }) =>
      updateBusinessUnitMaster(vars.id, vars.payload),
    onSuccess: useMasterInvalidator(),
  });
}

export function useCreateCategoryMutation() {
  return useMutation({ mutationFn: createCategoryMaster, onSuccess: useMasterInvalidator() });
}

export function useUpdateCategoryMutation() {
  return useMutation({
    mutationFn: (vars: { id: string; payload: UpdateCategoryInput }) => updateCategoryMaster(vars.id, vars.payload),
    onSuccess: useMasterInvalidator(),
  });
}

export function useSplitFlatCategoriesMutation() {
  return useMutation({ mutationFn: splitFlatCategories, onSuccess: useMasterInvalidator() });
}

export function useToggleMasterStatusMutation() {
  return useMutation({
    mutationFn: (args: {
      entity: 'customers' | 'suppliers' | 'products' | 'business-units';
      id: string;
      status: 'active' | 'inactive';
    }) => toggleMasterStatus(args.entity, args.id, args.status),
    onSuccess: useMasterInvalidator(),
  });
}
