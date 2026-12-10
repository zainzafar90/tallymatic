import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import { fixedAssetsApi } from './fixed-assets.api';

export function useFixedAssetsOverview() {
  return useQuery({
    queryKey: queryKeys.fixedAssetsOverview,
    queryFn: ({ signal }) => fixedAssetsApi.getOverview(signal),
  });
}

export function useFixedAssetsMutations() {
  const qc = useQueryClient();
  const invalidate = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: queryKeys.fixedAssetsOverview }),
      qc.invalidateQueries({ queryKey: queryKeys.accountingRoot }),
    ]);
  };

  return {
    register: useMutation({ mutationFn: fixedAssetsApi.register, onSuccess: invalidate }),
    runDepreciation: useMutation({ mutationFn: fixedAssetsApi.runDepreciation, onSuccess: invalidate }),
    dispose: useMutation({
      mutationFn: (p: { id: string; body: Record<string, unknown> }) => fixedAssetsApi.dispose(p.id, p.body),
      onSuccess: invalidate,
    }),
  };
}
