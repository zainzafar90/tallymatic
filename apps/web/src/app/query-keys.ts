import type { QueryClient } from '@tanstack/react-query';

export const queryKeys = {
  session: ['session'] as const,
  orgProfile: ['org-profile'] as const,
  masters: ['masters'] as const,
  purchases: ['purchases'] as const,
  banking: ['banking'] as const,
  bankingAccounts: ['banking-accounts'] as const,
  khata: ['khata'] as const,
  accountingRoot: ['accounting'] as const,
  coaAccounts: ['accounting', 'accounts'] as const,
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
  dashboard: (role: string, period = 'month', months = 6) => ['dashboard', role, period, months] as const,
  dashboardRoot: ['dashboard'] as const,
  salesRegister: ['sales-register'] as const,
  salesReceipts: ['sales-receipts'] as const,
  customerStatementRoot: ['customer-statement'] as const,
  salesInvoiceDetail: (id: string) => ['sales-invoice-detail', id] as const,
  priceLists: ['price-lists'] as const,
  salesPipeline: ['sales-pipeline'] as const,
  platformOverview: ['platform-overview'] as const,
  publicKhata: (token: string) => ['public-khata', token] as const,
};

export function invalidateLedgerQueries(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.khata });
  void queryClient.invalidateQueries({ queryKey: queryKeys.dashboardRoot });
  void queryClient.invalidateQueries({ queryKey: queryKeys.banking });
  void queryClient.invalidateQueries({ queryKey: queryKeys.bankingAccounts });
  void queryClient.invalidateQueries({ queryKey: queryKeys.salesRegister });
  void queryClient.invalidateQueries({ queryKey: queryKeys.salesReceipts });
  void queryClient.invalidateQueries({ queryKey: queryKeys.customerStatementRoot });
  void queryClient.invalidateQueries({ queryKey: queryKeys.salesPipeline });
  void queryClient.invalidateQueries({ queryKey: queryKeys.priceLists });
  void queryClient.invalidateQueries({ queryKey: queryKeys.purchases });
  void queryClient.invalidateQueries({ queryKey: queryKeys.accountingRoot });
  void queryClient.invalidateQueries({ queryKey: queryKeys.shelfWarranty });
  void queryClient.invalidateQueries({ queryKey: queryKeys.warehousesOverview });
  void queryClient.invalidateQueries({ queryKey: queryKeys.taxOverview });
  void queryClient.invalidateQueries({ queryKey: queryKeys.fxOverview });
}
