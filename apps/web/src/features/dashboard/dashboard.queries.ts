import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import { fetchDashboardOverview, type DashboardPeriod } from './dashboard.api';

export function useDashboardOverview(role: string, period: DashboardPeriod = 'month', months = 6) {
  return useQuery({
    queryKey: queryKeys.dashboard(role, period, months),
    queryFn: () => fetchDashboardOverview(role, period, months),
    placeholderData: keepPreviousData,
  });
}
