import type { QueryClient } from '@tanstack/react-query';

export const queryKeys = {
  khata: ['khata'] as const,
  accountingRoot: ['accounting'] as const,
  accounting: (basis: string, unitFilter: string) => ['accounting', basis, unitFilter] as const,
  shelfWarranty: ['shelf-warranty'] as const,
  reportsCatalog: ['reports-catalog'] as const,
  publicKhata: (token: string) => ['public-khata', token] as const,
};

export function invalidateLedgerQueries(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.khata });
  void queryClient.invalidateQueries({ queryKey: queryKeys.accountingRoot });
  void queryClient.invalidateQueries({ queryKey: queryKeys.shelfWarranty });
}
