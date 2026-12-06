import { useQuery } from '@tanstack/react-query';
import { fetchReportsCatalog } from './reports.api';

export function useReportsCatalog() {
  return useQuery({
    queryKey: ['reports-catalog'],
    queryFn: fetchReportsCatalog,
  });
}
