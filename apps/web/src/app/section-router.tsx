import { lazy, Suspense } from 'react';
import type { KhataOverviewResponse } from '../features/khata/khata.types';
import type { AppSection } from './nav-items';

const DashboardPage = lazy(() => import('../features/dashboard/dashboard-page').then((m) => ({ default: m.DashboardPage })));
const KhataPage = lazy(() => import('../features/khata/khata-page').then((m) => ({ default: m.KhataPage })));
const SalesInvoicesPage = lazy(() => import('../features/sales/sales-invoices-page').then((m) => ({ default: m.SalesInvoicesPage })));
const SalesReceiptsPage = lazy(() => import('../features/sales/sales-receipts-page').then((m) => ({ default: m.SalesReceiptsPage })));
const SalesCustomersPage = lazy(() => import('../features/sales/sales-customers-page').then((m) => ({ default: m.SalesCustomersPage })));
const NewSalesInvoicePage = lazy(() => import('../features/sales/new-sales-invoice-page').then((m) => ({ default: m.NewSalesInvoicePage })));
const RecordReceiptPage = lazy(() => import('../features/sales/record-receipt-page').then((m) => ({ default: m.RecordReceiptPage })));
const SalesPipelinePage = lazy(() => import('../features/sales/sales-pipeline-page').then((m) => ({ default: m.SalesPipelinePage })));
const PosPage = lazy(() => import('../features/pos/pos-page').then((m) => ({ default: m.PosPage })));
const PurchasesPage = lazy(() => import('../features/purchases/purchases-page').then((m) => ({ default: m.PurchasesPage })));
const NewSupplierBillPage = lazy(() => import('../features/purchases/new-supplier-bill-page').then((m) => ({ default: m.NewSupplierBillPage })));
const BankingPage = lazy(() => import('../features/banking/banking-page').then((m) => ({ default: m.BankingPage })));
const MastersPage = lazy(() => import('../features/masters/masters-page').then((m) => ({ default: m.MastersPage })));
const PriceListsPage = lazy(() => import('../features/inventory/price-lists-page').then((m) => ({ default: m.PriceListsPage })));
const AccountingPage = lazy(() => import('../features/accounting/accounting-page').then((m) => ({ default: m.AccountingPage })));
const ShelfWarrantyPage = lazy(() => import('../features/shelf-warranty/shelf-warranty-page').then((m) => ({ default: m.ShelfWarrantyPage })));
const WarehousesPage = lazy(() => import('../features/inventory/warehouses-page').then((m) => ({ default: m.WarehousesPage })));
const ManufacturingPage = lazy(() => import('../features/manufacturing/manufacturing-page').then((m) => ({ default: m.ManufacturingPage })));
const FixedAssetsPage = lazy(() => import('../features/fixed-assets/fixed-assets-page').then((m) => ({ default: m.FixedAssetsPage })));
const ProjectsBudgetsPage = lazy(() => import('../features/projects-budgets/projects-budgets-page').then((m) => ({ default: m.ProjectsBudgetsPage })));
const WorkforceRecurringPage = lazy(() => import('../features/workforce-recurring/workforce-recurring-page').then((m) => ({ default: m.WorkforceRecurringPage })));
const TaxPage = lazy(() => import('../features/tax/tax-page').then((m) => ({ default: m.TaxPage })));
const FxPage = lazy(() => import('../features/fx/fx-page').then((m) => ({ default: m.FxPage })));
const GovernancePage = lazy(() => import('../features/governance/governance-page').then((m) => ({ default: m.GovernancePage })));
const ReportsPage = lazy(() => import('../features/reports/reports-page').then((m) => ({ default: m.ReportsPage })));
const PlatformPage = lazy(() => import('../features/platform/platform-page').then((m) => ({ default: m.PlatformPage })));
const SettingsHubPage = lazy(() => import('../features/settings/settings-hub-page').then((m) => ({ default: m.SettingsHubPage })));

export interface SectionRouterProps {
  activeSection: AppSection;
  khataData?: KhataOverviewResponse;
  onNavigate: (section: AppSection) => void;
}

export function SectionRouter({ activeSection, khataData, onNavigate }: SectionRouterProps) {
  return (
    <Suspense fallback={<div className="py-10 text-center text-sm text-zinc-500">Loading view...</div>}>
      {activeSection === 'dashboard' && <DashboardPage onNavigate={onNavigate} />}
      {activeSection === 'khata' && khataData && <KhataPage data={khataData} />}
      {activeSection === 'sales-invoices' && <SalesInvoicesPage onNavigate={onNavigate} />}
      {activeSection === 'sales-receipts' && <SalesReceiptsPage onNavigate={onNavigate} />}
      {activeSection === 'sales-customers' && <SalesCustomersPage onNavigate={onNavigate} />}
      {activeSection === 'new-invoice' && <NewSalesInvoicePage onNavigate={onNavigate} />}
      {activeSection === 'record-receipt' && <RecordReceiptPage onNavigate={onNavigate} />}
      {activeSection === 'sales-pipeline' && <SalesPipelinePage />}
      {activeSection === 'pos' && khataData && <PosPage data={khataData} />}
      {activeSection === 'purchases' && <PurchasesPage />}
      {activeSection === 'purchase-suppliers' && <MastersPage lockedTab="suppliers" />}
      {activeSection === 'new-supplier-bill' && <NewSupplierBillPage onNavigate={onNavigate} />}
      {activeSection === 'banking' && <BankingPage />}
      {activeSection === 'masters' && <MastersPage />}
      {activeSection === 'inventory-products' && <MastersPage lockedTab="products" />}
      {activeSection === 'price-lists' && <PriceListsPage />}
      {activeSection === 'warranty' && khataData && <ShelfWarrantyPage today={khataData.today} />}
      {activeSection === 'warehouses' && <WarehousesPage />}
      {activeSection === 'manufacturing' && <ManufacturingPage />}
      {activeSection === 'fixed-assets' && <FixedAssetsPage />}
      {activeSection === 'projects-budgets' && <ProjectsBudgetsPage />}
      {activeSection === 'workforce-recurring' && <WorkforceRecurringPage />}
      {activeSection === 'accounting' && khataData && <AccountingPage businessUnits={khataData.businessUnits} />}
      {activeSection === 'tax' && <TaxPage />}
      {activeSection === 'fx' && <FxPage />}
      {activeSection === 'governance' && <GovernancePage />}
      {activeSection === 'reports' && <ReportsPage />}
      {activeSection === 'platform' && <PlatformPage />}
      {activeSection === 'settings' && <SettingsHubPage onNavigate={onNavigate} />}
    </Suspense>
  );
}
