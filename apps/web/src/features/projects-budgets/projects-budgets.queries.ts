import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import { projectsBudgetsApi } from './projects-budgets.api';

export function useProjectsBudgetsOverview() {
  return useQuery({
    queryKey: queryKeys.projectsBudgetsOverview,
    queryFn: projectsBudgetsApi.getOverview,
  });
}

export function useProjectsBudgetsMutations() {
  const qc = useQueryClient();
  const invalidate = async () => {
    await qc.invalidateQueries({ queryKey: queryKeys.projectsBudgetsOverview });
  };

  return {
    createProject: useMutation({ mutationFn: projectsBudgetsApi.createProject, onSuccess: invalidate }),
    createBudget: useMutation({ mutationFn: projectsBudgetsApi.createBudget, onSuccess: invalidate }),
  };
}
