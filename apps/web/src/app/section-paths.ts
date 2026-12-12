import type { AppSection } from './nav-items';

export const SECTION_PATHS: Record<AppSection, string> = {
  dashboard: '/',
  pos: '/pos',
  khata: '/khata',
  'sales-invoices': '/sales/invoices',
  'sales-all': '/sales/all',
  'purchases-all': '/purchases/all',
  'new-invoice': '/sales/invoices/new',
  'sales-receipts': '/sales/receipts',
  'record-receipt': '/sales/receipts/new',
  'sales-returns': '/sales/returns',
  'sales-quotations': '/sales/quotations',
  'sales-quotation-workbench': '/sales/quotations/edit',
  'sales-orders': '/sales/orders',
  'sales-customers': '/sales/customers',
  purchases: '/purchases/bills',
  'new-supplier-bill': '/purchases/bills/new',
  'purchase-payments': '/purchases/payments',
  'purchase-orders': '/purchases/orders',
  'purchase-suppliers': '/purchases/suppliers',
  'inventory-products': '/inventory/products',
  'inventory-adjustments': '/inventory/adjustments',
  'inventory-barcodes': '/inventory/barcodes',
  warehouses: '/inventory/warehouses',
  'price-lists': '/inventory/price-lists',
  warranty: '/inventory/warranty',
  manufacturing: '/inventory/manufacturing',
  banking: '/accounts/cash-bank',
  'banking-payments': '/accounts/cash-bank/payments',
  'banking-receipts': '/accounts/cash-bank/receipts',
  'banking-transfers': '/accounts/cash-bank/transfers',
  'banking-contra': '/accounts/cash-bank/contra',
  'banking-reconcile': '/accounts/cash-bank/reconcile',
  'banking-cheques': '/accounts/cheques',
  accounting: '/accounts/journals',
  'accounting-coa': '/accounts/chart',
  tax: '/accounts/tax',
  fx: '/accounts/currencies',
  'fixed-assets': '/accounts/fixed-assets',
  'projects-budgets': '/accounts/projects',
  'workforce-employees': '/accounts/staff',
  'workforce-targets': '/accounts/staff/targets',
  'workforce-recurring': '/accounts/staff/recurring',
  governance: '/governance',
  reports: '/reports',
  settings: '/settings',
};

const PATH_SECTIONS = new Map<string, AppSection>(
  Object.entries(SECTION_PATHS).map(([section, path]) => [path, section as AppSection])
);

export function sectionFromPath(pathname: string): AppSection | null {
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;

  return PATH_SECTIONS.get(trimmed) ?? null;
}
