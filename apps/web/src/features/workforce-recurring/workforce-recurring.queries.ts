import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import { workforceRecurringApi } from './workforce-recurring.api';

export function useWorkforceOverview(enabled = true) {
  return useQuery({ enabled, queryKey: queryKeys.workforceOverview, queryFn: ({ signal }) => workforceRecurringApi.getWorkforce(signal) });
}

export function useRecurringOverview(enabled = true) {
  return useQuery({ enabled, queryKey: queryKeys.recurringOverview, queryFn: ({ signal }) => workforceRecurringApi.getRecurring(signal) });
}

export function useWorkforceRecurringMutations() {
  const qc = useQueryClient();
  const invalidate = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: queryKeys.workforceOverview }),
      qc.invalidateQueries({ queryKey: queryKeys.recurringOverview }),
      qc.invalidateQueries({ queryKey: queryKeys.salesRegister }),
      qc.invalidateQueries({ queryKey: queryKeys.accountingRoot }),
    ]);
  };

  return {
    createEmployee: useMutation({ mutationFn: workforceRecurringApi.createEmployee, onSuccess: invalidate }),
    updateEmployee: useMutation({
      mutationFn: (p: { id: string; body: Record<string, unknown> }) => workforceRecurringApi.updateEmployee(p.id, p.body),
      onSuccess: invalidate,
    }),
    createTarget: useMutation({ mutationFn: workforceRecurringApi.createTarget, onSuccess: invalidate }),
    accrueCommission: useMutation({ mutationFn: workforceRecurringApi.accrueCommission, onSuccess: invalidate }),
    payCommission: useMutation({
      mutationFn: (p: { id: string; body: Record<string, unknown> }) => workforceRecurringApi.payCommission(p.id, p.body),
      onSuccess: invalidate,
    }),
    createTemplate: useMutation({ mutationFn: workforceRecurringApi.createTemplate, onSuccess: invalidate }),
    updateTemplateStatus: useMutation({
      mutationFn: (p: { id: string; status: 'active' | 'paused' | 'cancelled' }) =>
        workforceRecurringApi.updateTemplateStatus(p.id, p.status),
      onSuccess: invalidate,
    }),
    executeTemplate: useMutation({
      mutationFn: (p: { id: string; scheduledDate?: string }) =>
        workforceRecurringApi.executeTemplate(p.id, p.scheduledDate),
      onSuccess: invalidate,
    }),
    runDue: useMutation({ mutationFn: workforceRecurringApi.runDue, onSuccess: invalidate }),
  };
}
