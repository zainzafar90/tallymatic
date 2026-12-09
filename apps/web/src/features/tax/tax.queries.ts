import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import {
  fetchIrisAnnexH1,
  fetchIrisAnnexJ,
  fetchTaxOverview,
  patchTaxRate,
  postTaxRate,
  postWhtRemittance,
} from './tax.api';

export function useTaxOverview() {
  return useQuery({ queryKey: queryKeys.taxOverview, queryFn: fetchTaxOverview });
}

export function useIrisAnnexH1(month: string) {
  return useQuery({ queryKey: [...queryKeys.taxOverview, 'h1', month], queryFn: () => fetchIrisAnnexH1(month), enabled: Boolean(month) });
}

export function useIrisAnnexJ(month: string) {
  return useQuery({ queryKey: [...queryKeys.taxOverview, 'j', month], queryFn: () => fetchIrisAnnexJ(month), enabled: Boolean(month) });
}

export function useTaxMutations() {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.taxOverview });
    void qc.invalidateQueries({ queryKey: ['accounting'] });
    void qc.invalidateQueries({ queryKey: queryKeys.banking });
  };

  return {
    createRate: useMutation({ mutationFn: postTaxRate, onSuccess: invalidate }),
    updateRate: useMutation({
      mutationFn: (vars: { id: string; payload: Record<string, unknown> }) => patchTaxRate(vars.id, vars.payload),
      onSuccess: invalidate,
    }),
    remitWht: useMutation({ mutationFn: postWhtRemittance, onSuccess: invalidate }),
  };
}
