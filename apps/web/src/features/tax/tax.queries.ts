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

export function useIrisAnnexH1() {
  return useQuery({ queryKey: [...queryKeys.taxOverview, 'h1'], queryFn: fetchIrisAnnexH1 });
}

export function useIrisAnnexJ() {
  return useQuery({ queryKey: [...queryKeys.taxOverview, 'j'], queryFn: fetchIrisAnnexJ });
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
