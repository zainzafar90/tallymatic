import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import type { KhataOverviewResponse } from '../features/khata/khata.types';
import type { AppSection, NavigateFn, NavParams } from './nav-items';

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
const PurchaseSuppliersPage = lazy(() => import('../features/purchases/purchase-suppliers-page').then((m) => ({ default: m.PurchaseSuppliersPage })));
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

const BANKING_SECTION_TAB: Partial<Record<AppSection, string>> = {
  banking: 'accounts',
  'banking-payments': 'payments',
  'banking-receipts': 'receipts',
  'banking-transfers': 'transfers',
  'banking-contra': 'contra',
  'banking-reconcile': 'reconcile',
  'banking-cheques': 'cheques',
};

const PURCHASE_SECTION_TAB: Partial<Record<AppSection, 'orders' | 'bills' | 'payments'>> = {
  'purchase-orders': 'orders',
  purchases: 'bills',
  'purchase-payments': 'payments',
};

const WAREHOUSE_SECTION_TAB: Partial<Record<AppSection, 'warehouses' | 'adjustments' | 'barcodes'>> = {
  warehouses: 'warehouses',
  'inventory-adjustments': 'adjustments',
  'inventory-barcodes': 'barcodes',
};

const WORKFORCE_SECTION_TAB: Partial<Record<AppSection, 'employees' | 'targets' | 'recurring'>> = {
  'workforce-employees': 'employees',
  'workforce-targets': 'targets',
  'workforce-recurring': 'recurring',
};

export interface SectionRouterProps {
  activeSection: AppSection;
  navParams: NavParams;
  navSeq: number;
  khataData?: KhataOverviewResponse;
  onNavigate: NavigateFn;
  onConsumeAction: () => void;
}

export function SectionRouter({
  activeSection,
  navParams,
  navSeq,
  khataData,
  onNavigate,
  onConsumeAction,
}: SectionRouterProps) {
  const { t } = useTranslation('nav');
  const bankingTab = BANKING_SECTION_TAB[activeSection];
  const purchaseTab = PURCHASE_SECTION_TAB[activeSection];
  const warehouseTab = WAREHOUSE_SECTION_TAB[activeSection];
  const workforceTab = WORKFORCE_SECTION_TAB[activeSection];
  const isPipeline = activeSection === 'sales-quotations' || activeSection === 'sales-orders' || activeSection === 'sales-pipeline';

  return (
    <Suspense fallback={<div className="py-10 text-center text-sm text-zinc-500">{t('shell.loadingView')}</div>}>
      {activeSection === 'dashboard' && <DashboardPage onNavigate={onNavigate} />}
      {activeSection === 'khata' && khataData && (
        <KhataPage data={khataData} initialAction={navParams.action} actionSeq={navSeq} onConsumeAction={onConsumeAction} />
      )}
      {isPipeline && (
        <SalesPipelinePage
          initialTab={activeSection === 'sales-orders' ? 'orders' : 'quotations'}
          initialAction={navParams.action}
          actionSeq={navSeq}
          onConsumeAction={onConsumeAction}
        />
      )}
      {activeSection === 'sales-invoices' && <SalesInvoicesPage onNavigate={onNavigate} />}
      {activeSection === 'sales-receipts' && <SalesReceiptsPage onNavigate={onNavigate} />}
      {activeSection === 'sales-customers' && (
        <SalesCustomersPage
          onNavigate={onNavigate}
          initialCustomerId={navParams.customerId}
          initialAction={navParams.action}
          actionSeq={navSeq}
          onConsumeAction={onConsumeAction}
        />
      )}
      {activeSection === 'new-invoice' && (
        <NewSalesInvoicePage
          key={`${navParams.customerId ?? ''}-${navParams.invoiceId ?? ''}-${navSeq}`}
          onNavigate={onNavigate}
          initialCustomerId={navParams.customerId}
          initialCopyInvoiceId={navParams.invoiceId}
        />
      )}
      {activeSection === 'record-receipt' && (
        <RecordReceiptPage
          key={`${navParams.customerId ?? ''}-${navParams.invoiceId ?? ''}-${navSeq}`}
          onNavigate={onNavigate}
          initialCustomerId={navParams.customerId}
          initialInvoiceId={navParams.invoiceId}
        />
      )}
      {activeSection === 'pos' && khataData && <PosPage data={khataData} />}
      {purchaseTab && (
        <PurchasesPage
          onNavigate={onNavigate}
          initialTab={purchaseTab}
          initialAction={navParams.action}
          initialSupplierId={navParams.supplierId}
          actionSeq={navSeq}
          onConsumeAction={onConsumeAction}
        />
      )}
      {activeSection === 'purchase-suppliers' && (
        <PurchaseSuppliersPage onNavigate={onNavigate} initialAction={navParams.action} actionSeq={navSeq} onConsumeAction={onConsumeAction} />
      )}
      {activeSection === 'new-supplier-bill' && (
        <NewSupplierBillPage key={`${navParams.poId ?? ''}-${navSeq}`} onNavigate={onNavigate} initialPoId={navParams.poId} />
      )}
      {bankingTab && (
        <BankingPage
          initialAction={navParams.action}
          initialTab={navParams.bankingTab ?? bankingTab}
          initialBankAccountId={navParams.bankAccountId}
          actionSeq={navSeq}
          onConsumeAction={onConsumeAction}
        />
      )}
      {activeSection === 'masters' && (
        <MastersPage initialAction={navParams.action} actionSeq={navSeq} onConsumeAction={onConsumeAction} />
      )}
      {activeSection === 'inventory-products' && (
        <MastersPage
          lockedTab="products"
          initialStockFilter={navParams.stockFilter}
          initialAction={navParams.action}
          actionSeq={navSeq}
          onConsumeAction={onConsumeAction}
        />
      )}
      {activeSection === 'price-lists' && (
        <PriceListsPage initialAction={navParams.action} actionSeq={navSeq} onConsumeAction={onConsumeAction} />
      )}
      {activeSection === 'warranty' && khataData && <ShelfWarrantyPage today={khataData.today} />}
      {warehouseTab && (
        <WarehousesPage
          initialTab={warehouseTab}
          initialAction={navParams.action}
          actionSeq={navSeq}
          onConsumeAction={onConsumeAction}
        />
      )}
      {activeSection === 'manufacturing' && <ManufacturingPage />}
      {activeSection === 'fixed-assets' && <FixedAssetsPage />}
      {activeSection === 'projects-budgets' && <ProjectsBudgetsPage />}
      {workforceTab && <WorkforceRecurringPage initialTab={workforceTab} actionSeq={navSeq} />}
      {(activeSection === 'accounting' || activeSection === 'accounting-coa') && khataData && (
        <AccountingPage
          businessUnits={khataData.businessUnits}
          initialView={activeSection === 'accounting-coa' ? 'coa' : 'ledger'}
          initialAction={navParams.action}
          actionSeq={navSeq}
          onConsumeAction={onConsumeAction}
        />
      )}
      {activeSection === 'tax' && <TaxPage />}
      {activeSection === 'fx' && <FxPage />}
      {activeSection === 'governance' && <GovernancePage onNavigate={onNavigate} />}
      {activeSection === 'reports' && <ReportsPage initialReportId={navParams.reportId} />}
      {activeSection === 'platform' && <PlatformPage />}
      {activeSection === 'settings' && (
        <SettingsHubPage key={`${navParams.settingsTab ?? 'default'}-${navSeq}`} initialTab={navParams.settingsTab} onNavigate={onNavigate} />
      )}
    </Suspense>
  );
}
