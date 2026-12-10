import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import { fetchReportsCatalog } from './reports.api';

export function useReportsCatalog() {
  return useQuery({
    queryKey: queryKeys.reportsCatalog,
    queryFn: ({ signal }) => fetchReportsCatalog(signal),
  });
}
