import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import {
  fetchFxExposures,
  fetchFxOverview,
  postExchangeRate,
  postFxRevaluation,
  postMonthEndRevaluation,
} from './fx.api';

export function useFxOverview() {
  return useQuery({ queryKey: queryKeys.fxOverview, queryFn: ({ signal }) => fetchFxOverview(signal) });
}

export function useFxExposures(asOfDate: string, enabled: boolean) {
  return useQuery({
    queryKey: ['fx-exposures', asOfDate],
    queryFn: ({ signal }) => fetchFxExposures(asOfDate, signal),
    enabled,
  });
}

export function useFxMutations() {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.fxOverview });
    void qc.invalidateQueries({ queryKey: ['fx-exposures'] });
    void qc.invalidateQueries({ queryKey: ['accounting'] });
    void qc.invalidateQueries({ queryKey: queryKeys.banking });
  };

  return {
    saveRate: useMutation({ mutationFn: postExchangeRate, onSuccess: invalidate }),
    runRevaluation: useMutation({ mutationFn: postFxRevaluation, onSuccess: invalidate }),
    runMonthEndRevaluation: useMutation({ mutationFn: postMonthEndRevaluation, onSuccess: invalidate }),
  };
}
