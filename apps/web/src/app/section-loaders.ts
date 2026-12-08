import { lazy } from 'react';
import type { AppSection } from './nav-items';

const loadDashboard = () => import('../features/dashboard/dashboard-page');
const loadKhata = () => import('../features/khata/khata-page');
const loadSalesInvoices = () => import('../features/sales/sales-invoices-page');
const loadSalesReceipts = () => import('../features/sales/sales-receipts-page');
const loadSalesCustomers = () => import('../features/sales/sales-customers-page');
const loadNewSalesInvoice = () => import('../features/sales/new-sales-invoice-page');
const loadRecordReceipt = () => import('../features/sales/record-receipt-page');
const loadSalesPipeline = () => import('../features/sales/sales-pipeline-page');
const loadQuotations = () => import('../features/quotations/quotations-page');
const loadQuotationWorkbench = () => import('../features/quotations/quotation-workbench-page');
const loadPos = () => import('../features/pos/pos-page');
const loadPurchases = () => import('../features/purchases/purchases-page');
const loadPurchaseSuppliers = () => import('../features/purchases/purchase-suppliers-page');
const loadNewSupplierBill = () => import('../features/purchases/new-supplier-bill-page');
const loadBanking = () => import('../features/banking/banking-page');
const loadMasters = () => import('../features/masters/masters-page');
const loadPriceLists = () => import('../features/inventory/price-lists-page');
const loadAccounting = () => import('../features/accounting/accounting-page');
const loadShelfWarranty = () => import('../features/shelf-warranty/shelf-warranty-page');
const loadWarehouses = () => import('../features/inventory/warehouses-page');
const loadManufacturing = () => import('../features/manufacturing/manufacturing-page');
const loadFixedAssets = () => import('../features/fixed-assets/fixed-assets-page');
const loadProjectsBudgets = () => import('../features/projects-budgets/projects-budgets-page');
const loadWorkforceRecurring = () => import('../features/workforce-recurring/workforce-recurring-page');
const loadTax = () => import('../features/tax/tax-page');
const loadFx = () => import('../features/fx/fx-page');
const loadGovernance = () => import('../features/governance/governance-page');
const loadReports = () => import('../features/reports/reports-page');
const loadPlatform = () => import('../features/platform/platform-page');
const loadSettingsHub = () => import('../features/settings/settings-hub-page');

export const LazyPages = {
  DashboardPage: lazy(() => loadDashboard().then((m) => ({ default: m.DashboardPage }))),
  KhataPage: lazy(() => loadKhata().then((m) => ({ default: m.KhataPage }))),
  SalesInvoicesPage: lazy(() => loadSalesInvoices().then((m) => ({ default: m.SalesInvoicesPage }))),
  SalesReceiptsPage: lazy(() => loadSalesReceipts().then((m) => ({ default: m.SalesReceiptsPage }))),
  SalesCustomersPage: lazy(() => loadSalesCustomers().then((m) => ({ default: m.SalesCustomersPage }))),
  NewSalesInvoicePage: lazy(() => loadNewSalesInvoice().then((m) => ({ default: m.NewSalesInvoicePage }))),
  RecordReceiptPage: lazy(() => loadRecordReceipt().then((m) => ({ default: m.RecordReceiptPage }))),
  SalesPipelinePage: lazy(() => loadSalesPipeline().then((m) => ({ default: m.SalesPipelinePage }))),
  QuotationsPage: lazy(() => loadQuotations().then((m) => ({ default: m.QuotationsPage }))),
  QuotationWorkbenchPage: lazy(() => loadQuotationWorkbench().then((m) => ({ default: m.QuotationWorkbenchPage }))),
  PosPage: lazy(() => loadPos().then((m) => ({ default: m.PosPage }))),
  PurchasesPage: lazy(() => loadPurchases().then((m) => ({ default: m.PurchasesPage }))),
  PurchaseSuppliersPage: lazy(() => loadPurchaseSuppliers().then((m) => ({ default: m.PurchaseSuppliersPage }))),
  NewSupplierBillPage: lazy(() => loadNewSupplierBill().then((m) => ({ default: m.NewSupplierBillPage }))),
  BankingPage: lazy(() => loadBanking().then((m) => ({ default: m.BankingPage }))),
  MastersPage: lazy(() => loadMasters().then((m) => ({ default: m.MastersPage }))),
  PriceListsPage: lazy(() => loadPriceLists().then((m) => ({ default: m.PriceListsPage }))),
  AccountingPage: lazy(() => loadAccounting().then((m) => ({ default: m.AccountingPage }))),
  ShelfWarrantyPage: lazy(() => loadShelfWarranty().then((m) => ({ default: m.ShelfWarrantyPage }))),
  WarehousesPage: lazy(() => loadWarehouses().then((m) => ({ default: m.WarehousesPage }))),
  ManufacturingPage: lazy(() => loadManufacturing().then((m) => ({ default: m.ManufacturingPage }))),
  FixedAssetsPage: lazy(() => loadFixedAssets().then((m) => ({ default: m.FixedAssetsPage }))),
  ProjectsBudgetsPage: lazy(() => loadProjectsBudgets().then((m) => ({ default: m.ProjectsBudgetsPage }))),
  WorkforceRecurringPage: lazy(() => loadWorkforceRecurring().then((m) => ({ default: m.WorkforceRecurringPage }))),
  TaxPage: lazy(() => loadTax().then((m) => ({ default: m.TaxPage }))),
  FxPage: lazy(() => loadFx().then((m) => ({ default: m.FxPage }))),
  GovernancePage: lazy(() => loadGovernance().then((m) => ({ default: m.GovernancePage }))),
  ReportsPage: lazy(() => loadReports().then((m) => ({ default: m.ReportsPage }))),
  PlatformPage: lazy(() => loadPlatform().then((m) => ({ default: m.PlatformPage }))),
  SettingsHubPage: lazy(() => loadSettingsHub().then((m) => ({ default: m.SettingsHubPage }))),
};

const SECTION_PREFETCH_MAP: Record<AppSection, () => Promise<unknown>> = {
  dashboard: loadDashboard,
  khata: loadKhata,
  'sales-quotations': loadQuotations,
  'sales-quotation-workbench': loadQuotationWorkbench,
  'sales-orders': loadSalesPipeline,
  'sales-invoices': loadSalesInvoices,
  'sales-receipts': loadSalesReceipts,
  'sales-customers': loadSalesCustomers,
  'new-invoice': loadNewSalesInvoice,
  'record-receipt': loadRecordReceipt,
  'sales-pipeline': loadSalesPipeline,
  pos: loadPos,
  'purchase-orders': loadPurchases,
  purchases: loadPurchases,
  'purchase-payments': loadPurchases,
  'purchase-suppliers': loadPurchaseSuppliers,
  'new-supplier-bill': loadNewSupplierBill,
  banking: loadBanking,
  'banking-payments': loadBanking,
  'banking-receipts': loadBanking,
  'banking-transfers': loadBanking,
  'banking-contra': loadBanking,
  'banking-reconcile': loadBanking,
  'banking-cheques': loadBanking,
  masters: loadMasters,
  'inventory-products': loadMasters,
  'inventory-adjustments': loadWarehouses,
  'inventory-barcodes': loadWarehouses,
  'price-lists': loadPriceLists,
  warranty: loadShelfWarranty,
  warehouses: loadWarehouses,
  manufacturing: loadManufacturing,
  'fixed-assets': loadFixedAssets,
  'projects-budgets': loadProjectsBudgets,
  'workforce-employees': loadWorkforceRecurring,
  'workforce-targets': loadWorkforceRecurring,
  'workforce-recurring': loadWorkforceRecurring,
  accounting: loadAccounting,
  'accounting-coa': loadAccounting,
  tax: loadTax,
  fx: loadFx,
  governance: loadGovernance,
  reports: loadReports,
  platform: loadPlatform,
  settings: loadSettingsHub,
};

const CORE_SECTIONS: AppSection[] = [
  'dashboard', 'khata', 'sales-invoices', 'sales-receipts', 'sales-customers',
  'purchases', 'banking', 'accounting', 'reports', 'settings',
];
const prefetched = new Set<() => Promise<unknown>>();

export function prefetchSection(section: AppSection): void {
  const loader = SECTION_PREFETCH_MAP[section];

  if (prefetched.has(loader)) {
    return;
  }

  prefetched.add(loader);
  void loader().catch(() => {
    prefetched.delete(loader);
  });
}

export function prefetchCoreSections(): void {
  for (const section of CORE_SECTIONS) {
    prefetchSection(section);
  }
}
