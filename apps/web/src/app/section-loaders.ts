import { lazy } from 'react';
import type { AppSection } from './nav-items';

const RELOAD_GUARD_KEY = 'tez_chunk_reload_at';

function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');

  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('ChunkLoadError')
  );
}

type LazyComponent = Parameters<typeof lazy>[0] extends () => Promise<{ default: infer C }> ? C : never;

function lazyWithRetry<T extends LazyComponent>(loader: () => Promise<{ default: T }>) {
  return lazy<T>(async () => {
    try {
      return await loader();
    } catch (firstErr) {
      await new Promise((resolve) => globalThis.setTimeout(resolve, 150));

      try {
        return await loader();
      } catch (secondErr) {
        if (typeof window !== 'undefined' && isChunkLoadError(secondErr ?? firstErr)) {
          const lastReload = Number(window.sessionStorage.getItem(RELOAD_GUARD_KEY) ?? '0');

          if (Date.now() - lastReload > 15_000) {
            window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
            window.location.reload();
          }
        }

        throw secondErr;
      }
    }
  });
}

const loadDashboard = () => import('../features/dashboard/dashboard-page');
const loadKhata = () => import('../features/khata/khata-page');
const loadSalesInvoices = () => import('../features/sales/sales-invoices-page');
const loadTradeRegister = () => import('../features/registers/trade-register-page');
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
const loadSettingsHub = () => import('../features/settings/settings-hub-page');

export const LazyPages = {
  TradeRegisterPage: lazyWithRetry(() => loadTradeRegister().then(m => ({ default: m.TradeRegisterPage }))),
  DashboardPage: lazyWithRetry(() => loadDashboard().then((m) => ({ default: m.DashboardPage }))),
  KhataPage: lazyWithRetry(() => loadKhata().then((m) => ({ default: m.KhataPage }))),
  SalesInvoicesPage: lazyWithRetry(() => loadSalesInvoices().then((m) => ({ default: m.SalesInvoicesPage }))),
  SalesReceiptsPage: lazyWithRetry(() => loadSalesReceipts().then((m) => ({ default: m.SalesReceiptsPage }))),
  SalesCustomersPage: lazyWithRetry(() => loadSalesCustomers().then((m) => ({ default: m.SalesCustomersPage }))),
  NewSalesInvoicePage: lazyWithRetry(() => loadNewSalesInvoice().then((m) => ({ default: m.NewSalesInvoicePage }))),
  RecordReceiptPage: lazyWithRetry(() => loadRecordReceipt().then((m) => ({ default: m.RecordReceiptPage }))),
  SalesPipelinePage: lazyWithRetry(() => loadSalesPipeline().then((m) => ({ default: m.SalesPipelinePage }))),
  QuotationsPage: lazyWithRetry(() => loadQuotations().then((m) => ({ default: m.QuotationsPage }))),
  QuotationWorkbenchPage: lazyWithRetry(() => loadQuotationWorkbench().then((m) => ({ default: m.QuotationWorkbenchPage }))),
  PosPage: lazyWithRetry(() => loadPos().then((m) => ({ default: m.PosPage }))),
  PurchasesPage: lazyWithRetry(() => loadPurchases().then((m) => ({ default: m.PurchasesPage }))),
  PurchaseSuppliersPage: lazyWithRetry(() => loadPurchaseSuppliers().then((m) => ({ default: m.PurchaseSuppliersPage }))),
  NewSupplierBillPage: lazyWithRetry(() => loadNewSupplierBill().then((m) => ({ default: m.NewSupplierBillPage }))),
  BankingPage: lazyWithRetry(() => loadBanking().then((m) => ({ default: m.BankingPage }))),
  MastersPage: lazyWithRetry(() => loadMasters().then((m) => ({ default: m.MastersPage }))),
  PriceListsPage: lazyWithRetry(() => loadPriceLists().then((m) => ({ default: m.PriceListsPage }))),
  AccountingPage: lazyWithRetry(() => loadAccounting().then((m) => ({ default: m.AccountingPage }))),
  ShelfWarrantyPage: lazyWithRetry(() => loadShelfWarranty().then((m) => ({ default: m.ShelfWarrantyPage }))),
  WarehousesPage: lazyWithRetry(() => loadWarehouses().then((m) => ({ default: m.WarehousesPage }))),
  ManufacturingPage: lazyWithRetry(() => loadManufacturing().then((m) => ({ default: m.ManufacturingPage }))),
  FixedAssetsPage: lazyWithRetry(() => loadFixedAssets().then((m) => ({ default: m.FixedAssetsPage }))),
  ProjectsBudgetsPage: lazyWithRetry(() => loadProjectsBudgets().then((m) => ({ default: m.ProjectsBudgetsPage }))),
  WorkforceRecurringPage: lazyWithRetry(() => loadWorkforceRecurring().then((m) => ({ default: m.WorkforceRecurringPage }))),
  TaxPage: lazyWithRetry(() => loadTax().then((m) => ({ default: m.TaxPage }))),
  FxPage: lazyWithRetry(() => loadFx().then((m) => ({ default: m.FxPage }))),
  GovernancePage: lazyWithRetry(() => loadGovernance().then((m) => ({ default: m.GovernancePage }))),
  ReportsPage: lazyWithRetry(() => loadReports().then((m) => ({ default: m.ReportsPage }))),
  SettingsHubPage: lazyWithRetry(() => loadSettingsHub().then((m) => ({ default: m.SettingsHubPage }))),
};

const SECTION_PREFETCH_MAP: Record<AppSection, () => Promise<unknown>> = {
  dashboard: loadDashboard,
  khata: loadKhata,
  'sales-quotations': loadQuotations,
  'sales-quotation-workbench': loadQuotationWorkbench,
  'sales-orders': loadSalesPipeline,
  'sales-invoices': loadSalesInvoices,
  'sales-all': loadTradeRegister,
  'purchases-all': loadTradeRegister,
  'sales-returns': loadSalesInvoices,
  'sales-receipts': loadSalesReceipts,
  'sales-customers': loadSalesCustomers,
  'new-invoice': loadNewSalesInvoice,
  'record-receipt': loadRecordReceipt,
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

const SLOW_NETS = new Set(['slow-2g', '2g', '3g']);

export function isSlowOrMeteredConnection(): boolean {
  const conn = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string; downlink?: number } }).connection
    : undefined;

  if (conn && (conn.saveData || (conn.effectiveType && SLOW_NETS.has(conn.effectiveType)) || (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 1.5))) {
    return true;
  }

  /* Fallback when Network Information API is unavailable */
  const navEntry = typeof performance !== 'undefined'
    ? (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)
    : undefined;

  return Boolean(navEntry && navEntry.domInteractive > 2500);
}

export function prefetchCoreSections(): () => void {
  if (isSlowOrMeteredConnection()) {
    return () => {};
  }

  const timers = CORE_SECTIONS.map((section, idx) =>
    globalThis.setTimeout(() => {
      if (!isSlowOrMeteredConnection()) {
        prefetchSection(section);
      }
    }, idx * 140)
  );

  return () => timers.forEach((id) => globalThis.clearTimeout(id));
}
