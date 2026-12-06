import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import { fetchAccountingStatements } from './accounting.api';
import type { AccountingBasis } from './accounting.types';

export function useAccountingStatements(basis: AccountingBasis, unitFilter: string) {
  return useQuery({
    queryKey: queryKeys.accounting(basis, unitFilter),
    queryFn: () => fetchAccountingStatements(basis, unitFilter || undefined),
  });
}
