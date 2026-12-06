import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import { fetchFxOverview, postExchangeRate, postFxRevaluation } from './fx.api';

export function useFxOverview() {
  return useQuery({ queryKey: queryKeys.fxOverview, queryFn: fetchFxOverview });
}

export function useFxMutations() {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.fxOverview });
    void qc.invalidateQueries({ queryKey: ['accounting'] });
    void qc.invalidateQueries({ queryKey: queryKeys.banking });
  };

  return {
    saveRate: useMutation({ mutationFn: postExchangeRate, onSuccess: invalidate }),
    runRevaluation: useMutation({ mutationFn: postFxRevaluation, onSuccess: invalidate }),
  };
}
