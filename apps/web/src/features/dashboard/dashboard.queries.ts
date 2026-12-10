import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import { fetchDashboardOverview, type DashboardPeriod } from './dashboard.api';

export function useDashboardOverview(role: string, period: DashboardPeriod = 'month', months = 6, branchId = '') {
  return useQuery({
    queryKey: queryKeys.dashboard(role, period, months, branchId),
    queryFn: ({ signal }) => fetchDashboardOverview(role, period, months, branchId, signal),
    placeholderData: keepPreviousData,
  });
}
