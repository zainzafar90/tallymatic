import {
  Briefcase,
  CheckSquare,
  FileBarChart2,
  Landmark,
  LayoutDashboard,
  Package,
  ReceiptText,
  ShoppingBag,
  type LucideIcon,
} from 'lucide-react';
import type { SmartModulesDto } from '../features/settings/smart-settings.api';

export type { NavActionValue, NavigateFn, NavParams, StockFilterValue } from './nav-params';
export { getQuickCreateColumns, type QuickCreateColumn, type QuickCreateItem } from './quick-create-items';

export type AppSection =
  | 'dashboard'
  | 'khata'
  | 'sales-quotations'
  | 'sales-orders'
  | 'sales-invoices'
  | 'sales-receipts'
  | 'sales-customers'
  | 'new-invoice'
  | 'record-receipt'
  | 'sales-pipeline'
  | 'pos'
  | 'purchase-orders'
  | 'purchases'
  | 'purchase-payments'
  | 'purchase-suppliers'
  | 'new-supplier-bill'
  | 'banking'
  | 'banking-payments'
  | 'banking-receipts'
  | 'banking-transfers'
  | 'banking-contra'
  | 'banking-reconcile'
  | 'banking-cheques'
  | 'masters'
  | 'inventory-products'
  | 'inventory-adjustments'
  | 'inventory-barcodes'
  | 'price-lists'
  | 'warranty'
  | 'warehouses'
  | 'manufacturing'
  | 'fixed-assets'
  | 'projects-budgets'
  | 'workforce-employees'
  | 'workforce-targets'
  | 'workforce-recurring'
  | 'accounting'
  | 'accounting-coa'
  | 'tax'
  | 'fx'
  | 'governance'
  | 'reports'
  | 'platform'
  | 'settings';

export interface ErpSubItem {
  id: AppSection;
  label: string;
  moduleKey?: keyof SmartModulesDto;
  showRiskBadge?: boolean;
}

export interface ErpMenuGroup {
  key: string;
  label: string;
  icon: LucideIcon;
  directSection?: AppSection;
  moduleKey?: keyof SmartModulesDto;
  children?: ErpSubItem[];
}

export const ERP_NAV_MENUS: ErpMenuGroup[] = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, directSection: 'dashboard' },
  {
    key: 'sales',
    label: 'Sales',
    icon: ReceiptText,
    children: [
      { id: 'sales-quotations', label: 'Quotations' },
      { id: 'sales-orders', label: 'Orders' },
      { id: 'sales-invoices', label: 'Invoices' },
      { id: 'sales-receipts', label: 'Receipts' },
      { id: 'sales-customers', label: 'Customers' },
      { id: 'khata', label: 'Customer Ledger', moduleKey: 'divisions' },
      { id: 'pos', label: 'POS Counter', moduleKey: 'pos' },
    ],
  },
  {
    key: 'purchases',
    label: 'Purchases',
    icon: ShoppingBag,
    children: [
      { id: 'purchase-orders', label: 'Purchase Orders' },
      { id: 'purchases', label: 'Bills' },
      { id: 'purchase-payments', label: 'Payments' },
      { id: 'purchase-suppliers', label: 'Suppliers' },
    ],
  },
  {
    key: 'inventory',
    label: 'Inventory',
    icon: Package,
    children: [
      { id: 'inventory-products', label: 'Products' },
      { id: 'price-lists', label: 'Price Lists', moduleKey: 'priceLists' },
      { id: 'inventory-adjustments', label: 'Stock Adjustment' },
      { id: 'inventory-barcodes', label: 'Print Barcodes' },
      { id: 'warehouses', label: 'Warehouses' },
      { id: 'warranty', label: 'Warranty & Claims', moduleKey: 'warranty', showRiskBadge: true },
      { id: 'manufacturing', label: 'Manufacturing', moduleKey: 'manufacturing' },
    ],
  },
  {
    key: 'accounts',
    label: 'Accounts',
    icon: Landmark,
    children: [
      { id: 'banking', label: 'Account Balances' },
      { id: 'banking-payments', label: 'Other Payments' },
      { id: 'banking-receipts', label: 'Other Receipts' },
      { id: 'banking-transfers', label: 'Transfers' },
      { id: 'banking-contra', label: 'Contra Payments' },
      { id: 'banking-reconcile', label: 'Reconcile' },
      { id: 'banking-cheques', label: 'Cheques & PDCs', moduleKey: 'chequePrinting' },
      { id: 'accounting', label: 'General Ledger' },
      { id: 'tax', label: 'Tax & FBR Filing' },
      { id: 'fixed-assets', label: 'Fixed Assets', moduleKey: 'fixedAssets' },
      { id: 'fx', label: 'Foreign Currencies', moduleKey: 'fx' },
      { id: 'projects-budgets', label: 'Projects & Budgets', moduleKey: 'projects' },
    ],
  },
  {
    key: 'workforce',
    label: 'Workforce',
    icon: Briefcase,
    moduleKey: 'workforce',
    children: [
      { id: 'workforce-employees', label: 'Employees' },
      { id: 'workforce-targets', label: 'Sales Targets' },
      { id: 'workforce-recurring', label: 'Recurring Entries' },
    ],
  },
  { key: 'tasks', label: 'Task Center', icon: CheckSquare, directSection: 'governance' },
  { key: 'reports', label: 'Reports Center', icon: FileBarChart2, directSection: 'reports' },
];

export const SECTION_LABELS: Record<AppSection, { group: string; title: string; moduleKey?: keyof SmartModulesDto }> = {
  dashboard: { group: 'Overview', title: 'Business Overview' },
  khata: { group: 'Sales', title: 'Customer Ledger', moduleKey: 'divisions' },
  'sales-quotations': { group: 'Sales', title: 'Quotations' },
  'sales-orders': { group: 'Sales', title: 'Sales Orders' },
  'sales-invoices': { group: 'Sales', title: 'Invoices' },
  'sales-receipts': { group: 'Sales', title: 'Receipts' },
  'sales-customers': { group: 'Sales', title: 'Customers' },
  'new-invoice': { group: 'Sales', title: 'New Sales Invoice' },
  'record-receipt': { group: 'Sales', title: 'Record Customer Receipt' },
  'sales-pipeline': { group: 'Sales', title: 'Quotations & Orders' },
  pos: { group: 'Sales', title: 'POS Counter', moduleKey: 'pos' },
  'purchase-orders': { group: 'Purchases', title: 'Purchase Orders' },
  purchases: { group: 'Purchases', title: 'Supplier Bills' },
  'purchase-payments': { group: 'Purchases', title: 'Supplier Payments' },
  'purchase-suppliers': { group: 'Purchases', title: 'Suppliers' },
  'new-supplier-bill': { group: 'Purchases', title: 'New Supplier Bill' },
  banking: { group: 'Accounts', title: 'Account Balances' },
  'banking-payments': { group: 'Accounts', title: 'Other Payments' },
  'banking-receipts': { group: 'Accounts', title: 'Other Receipts' },
  'banking-transfers': { group: 'Accounts', title: 'Transfers' },
  'banking-contra': { group: 'Accounts', title: 'Contra Payments' },
  'banking-reconcile': { group: 'Accounts', title: 'Bank Reconciliation' },
  'banking-cheques': { group: 'Accounts', title: 'Cheques & PDCs', moduleKey: 'chequePrinting' },
  masters: { group: 'Directory', title: 'Customers, Suppliers & Products' },
  'inventory-products': { group: 'Inventory', title: 'Products' },
  'inventory-adjustments': { group: 'Inventory', title: 'Stock Adjustment' },
  'inventory-barcodes': { group: 'Inventory', title: 'Print Barcodes' },
  'price-lists': { group: 'Inventory', title: 'Price Lists', moduleKey: 'priceLists' },
  warranty: { group: 'Inventory', title: 'Warranty & Claims', moduleKey: 'warranty' },
  warehouses: { group: 'Inventory', title: 'Warehouses' },
  manufacturing: { group: 'Inventory', title: 'Manufacturing', moduleKey: 'manufacturing' },
  'fixed-assets': { group: 'Accounts', title: 'Fixed Assets', moduleKey: 'fixedAssets' },
  'projects-budgets': { group: 'Accounts', title: 'Projects & Budgets', moduleKey: 'projects' },
  'workforce-employees': { group: 'Workforce', title: 'Employees', moduleKey: 'workforce' },
  'workforce-targets': { group: 'Workforce', title: 'Sales Targets', moduleKey: 'workforce' },
  'workforce-recurring': { group: 'Workforce', title: 'Recurring Entries', moduleKey: 'workforce' },
  accounting: { group: 'Accounts', title: 'General Ledger & Journals' },
  'accounting-coa': { group: 'Settings', title: 'Chart of Accounts' },
  tax: { group: 'Accounts', title: 'Tax & FBR Filing' },
  fx: { group: 'Accounts', title: 'Foreign Currencies', moduleKey: 'fx' },
  governance: { group: 'Task Center', title: 'Task Center' },
  reports: { group: 'Reports Center', title: 'Reports Center' },
  platform: { group: 'Settings', title: 'Import Data & Plan' },
  settings: { group: 'Settings', title: 'Workspace Settings' },
};

const VALID_SECTIONS = new Set<string>(Object.keys(SECTION_LABELS));

export function normalizeAppSection(raw: string): AppSection {
  return VALID_SECTIONS.has(raw) ? (raw as AppSection) : 'dashboard';
}

export function findMenuKeyForSection(section: AppSection): string | null {
  if (section === 'new-invoice' || section === 'record-receipt' || section === 'sales-pipeline') {
    return 'sales';
  }

  if (section === 'new-supplier-bill') {
    return 'purchases';
  }

  const match = ERP_NAV_MENUS.find((m) => m.children?.some((c) => c.id === section));

  return match?.key ?? null;
}
