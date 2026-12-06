import type { QueryClient } from '@tanstack/react-query';

export const queryKeys = {
  session: ['session'] as const,
  masters: ['masters'] as const,
  purchases: ['purchases'] as const,
  banking: ['banking'] as const,
  khata: ['khata'] as const,
  accountingRoot: ['accounting'] as const,
  accountingJournals: ['accounting', 'journals'] as const,
  accounting: (basis: string, unitFilter: string) => ['accounting', basis, unitFilter] as const,
  shelfWarranty: ['shelf-warranty'] as const,
  warehousesOverview: ['warehouses-overview'] as const,
  taxOverview: ['tax-overview'] as const,
  fxOverview: ['fx-overview'] as const,
  governanceOverview: ['governance-overview'] as const,
  manufacturingOverview: ['manufacturing-overview'] as const,
  fixedAssetsOverview: ['fixed-assets-overview'] as const,
  projectsBudgetsOverview: ['projects-budgets-overview'] as const,
  workforceOverview: ['workforce-overview'] as const,
  recurringOverview: ['recurring-overview'] as const,
  reportsCatalog: ['reports-catalog'] as const,
  dashboard: (role: string) => ['dashboard', role] as const,
  dashboardRoot: ['dashboard'] as const,
  salesPipeline: ['sales-pipeline'] as const,
  platformOverview: ['platform-overview'] as const,
  publicKhata: (token: string) => ['public-khata', token] as const,
};

export function invalidateLedgerQueries(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.khata });
  void queryClient.invalidateQueries({ queryKey: queryKeys.dashboardRoot });
  void queryClient.invalidateQueries({ queryKey: queryKeys.salesPipeline });
  void queryClient.invalidateQueries({ queryKey: queryKeys.accountingRoot });
  void queryClient.invalidateQueries({ queryKey: queryKeys.shelfWarranty });
  void queryClient.invalidateQueries({ queryKey: queryKeys.warehousesOverview });
  void queryClient.invalidateQueries({ queryKey: queryKeys.taxOverview });
  void queryClient.invalidateQueries({ queryKey: queryKeys.fxOverview });
}
