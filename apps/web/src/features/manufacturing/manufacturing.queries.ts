import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import { manufacturingApi } from './manufacturing.api';

export function useManufacturingOverview() {
  return useQuery({
    queryKey: queryKeys.manufacturingOverview,
    queryFn: ({ signal }) => manufacturingApi.getOverview(signal),
  });
}

export function useManufacturingMutations() {
  const qc = useQueryClient();
  const invalidate = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: queryKeys.manufacturingOverview }),
      qc.invalidateQueries({ queryKey: queryKeys.accountingRoot }),
      qc.invalidateQueries({ queryKey: queryKeys.shelfWarranty }),
    ]);
  };

  return {
    createBom: useMutation({ mutationFn: manufacturingApi.createBom, onSuccess: invalidate }),
    runAssembly: useMutation({ mutationFn: manufacturingApi.runAssembly, onSuccess: invalidate }),
    postLandedCost: useMutation({ mutationFn: manufacturingApi.postLandedCost, onSuccess: invalidate }),
    openLc: useMutation({ mutationFn: manufacturingApi.openLc, onSuccess: invalidate }),
    settleLc: useMutation({
      mutationFn: (p: { id: string; body: Record<string, unknown> }) => manufacturingApi.settleLc(p.id, p.body),
      onSuccess: invalidate,
    }),
  };
}
