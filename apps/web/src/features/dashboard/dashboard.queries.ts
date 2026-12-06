import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import { fetchDashboardOverview } from './dashboard.api';

export function useDashboardOverview(role: string) {
  return useQuery({
    queryKey: queryKeys.dashboard(role),
    queryFn: () => fetchDashboardOverview(role),
  });
}
