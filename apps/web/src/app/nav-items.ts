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
  | 'sales-invoices'
  | 'sales-receipts'
  | 'sales-customers'
  | 'new-invoice'
  | 'record-receipt'
  | 'sales-pipeline'
  | 'pos'
  | 'purchases'
  | 'purchase-suppliers'
  | 'new-supplier-bill'
  | 'banking'
  | 'masters'
  | 'inventory-products'
  | 'price-lists'
  | 'warranty'
  | 'warehouses'
  | 'manufacturing'
  | 'fixed-assets'
  | 'projects-budgets'
  | 'workforce-recurring'
  | 'accounting'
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
      { id: 'sales-pipeline', label: 'Quotations & Orders' },
      { id: 'sales-invoices', label: 'Invoices & Credits' },
      { id: 'sales-receipts', label: 'Receipts' },
      { id: 'sales-customers', label: 'Customers' },
      { id: 'khata', label: 'Party Khata' },
      { id: 'pos', label: 'POS Counter', moduleKey: 'pos' },
    ],
  },
  {
    key: 'purchases',
    label: 'Purchases',
    icon: ShoppingBag,
    children: [
      { id: 'purchases', label: 'Bills & Payments' },
      { id: 'new-supplier-bill', label: 'New Supplier Bill' },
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
      { id: 'warehouses', label: 'Warehouses' },
      { id: 'warranty', label: 'Warranty & Claims', moduleKey: 'warranty', showRiskBadge: true },
      { id: 'manufacturing', label: 'Manufacturing & Imports', moduleKey: 'manufacturing' },
    ],
  },
  {
    key: 'accounts',
    label: 'Accounts',
    icon: Landmark,
    children: [
      { id: 'banking', label: 'Bank & Cash Accounts' },
      { id: 'accounting', label: 'General Ledger' },
      { id: 'tax', label: 'Tax & FBR Filing' },
      { id: 'fixed-assets', label: 'Fixed Assets', moduleKey: 'fixedAssets' },
      { id: 'fx', label: 'Foreign Currencies', moduleKey: 'fx' },
      { id: 'projects-budgets', label: 'Projects & Budgets', moduleKey: 'projects' },
    ],
  },
  { key: 'workforce', label: 'Sales Team', icon: Briefcase, directSection: 'workforce-recurring', moduleKey: 'workforce' },
  { key: 'tasks', label: 'Task Center', icon: CheckSquare, directSection: 'governance' },
  { key: 'reports', label: 'Reports Center', icon: FileBarChart2, directSection: 'reports' },
];

export const SECTION_LABELS: Record<AppSection, { group: string; title: string; moduleKey?: keyof SmartModulesDto }> = {
  dashboard: { group: 'Overview', title: 'Business Overview' },
  khata: { group: 'Sales', title: 'Party Khata & Counter' },
  'sales-invoices': { group: 'Sales', title: 'Invoices & Credits' },
  'sales-receipts': { group: 'Sales', title: 'Receipts' },
  'sales-customers': { group: 'Sales', title: 'Customers' },
  'new-invoice': { group: 'Sales', title: 'New Sales Invoice' },
  'record-receipt': { group: 'Sales', title: 'Record Customer Receipt' },
  'sales-pipeline': { group: 'Sales', title: 'Quotations & Orders' },
  pos: { group: 'Sales', title: 'POS Counter', moduleKey: 'pos' },
  purchases: { group: 'Purchases', title: 'Bills & Payments' },
  'purchase-suppliers': { group: 'Purchases', title: 'Suppliers' },
  'new-supplier-bill': { group: 'Purchases', title: 'New Supplier Bill' },
  banking: { group: 'Accounts', title: 'Banks, Cash & Cheques' },
  masters: { group: 'Directory', title: 'Customers, Suppliers & Products' },
  'inventory-products': { group: 'Inventory', title: 'Products & Stock' },
  'price-lists': { group: 'Inventory', title: 'Wholesale Price Lists', moduleKey: 'priceLists' },
  warranty: { group: 'Inventory', title: 'Stock Warranty & Claims', moduleKey: 'warranty' },
  warehouses: { group: 'Inventory', title: 'Warehouses & Stock Transfers' },
  manufacturing: { group: 'Inventory', title: 'Manufacturing & Imports', moduleKey: 'manufacturing' },
  'fixed-assets': { group: 'Accounts', title: 'Fixed Assets & Depreciation', moduleKey: 'fixedAssets' },
  'projects-budgets': { group: 'Accounts', title: 'Projects & Budgets', moduleKey: 'projects' },
  'workforce-recurring': { group: 'Sales Team', title: 'Sales Team, Commissions & Recurring', moduleKey: 'workforce' },
  accounting: { group: 'Accounts', title: 'General Ledger & Journals' },
  tax: { group: 'Accounts', title: 'Tax & FBR Filing' },
  fx: { group: 'Accounts', title: 'Foreign Currencies', moduleKey: 'fx' },
  governance: { group: 'Task Center', title: 'Tasks & Approvals' },
  reports: { group: 'Reports Center', title: 'Financial & Business Reports' },
  platform: { group: 'Settings', title: 'Data Import, Integrations & Plan' },
  settings: { group: 'Settings', title: 'Business Settings' },
};

const VALID_SECTIONS = new Set<string>(Object.keys(SECTION_LABELS));

export function normalizeAppSection(raw: string): AppSection {
  return VALID_SECTIONS.has(raw) ? (raw as AppSection) : 'dashboard';
}

export function findMenuKeyForSection(section: AppSection): string | null {
  if (section === 'new-invoice' || section === 'record-receipt' || section === 'khata') {
    return 'sales';
  }

  const match = ERP_NAV_MENUS.find((m) => m.children?.some((c) => c.id === section));

  return match?.key ?? null;
}
