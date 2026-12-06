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

export type AppSection =
  | 'dashboard'
  | 'khata'
  | 'sales-invoices'
  | 'new-invoice'
  | 'record-receipt'
  | 'sales-pipeline'
  | 'pos'
  | 'purchases'
  | 'new-supplier-bill'
  | 'banking'
  | 'masters'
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
      { id: 'sales-invoices', label: 'Invoices & Credits' },
      { id: 'new-invoice', label: 'New Sales Invoice' },
      { id: 'record-receipt', label: 'Record Receipt' },
      { id: 'sales-pipeline', label: 'Quotations & Orders' },
      { id: 'pos', label: 'POS Counter', moduleKey: 'pos' },
      { id: 'masters', label: 'Customers' },
    ],
  },
  {
    key: 'purchases',
    label: 'Purchases',
    icon: ShoppingBag,
    children: [
      { id: 'purchases', label: 'Supplier Bills & Orders' },
      { id: 'new-supplier-bill', label: 'New Supplier Bill' },
      { id: 'masters', label: 'Suppliers' },
    ],
  },
  {
    key: 'inventory',
    label: 'Inventory',
    icon: Package,
    children: [
      { id: 'masters', label: 'Products & Stock' },
      { id: 'price-lists', label: 'Price Lists', moduleKey: 'priceLists' },
      { id: 'warehouses', label: 'Warehouses & Transfers' },
      { id: 'warranty', label: 'Warranty & Claims', moduleKey: 'warranty', showRiskBadge: true },
      { id: 'manufacturing', label: 'Manufacturing & LC', moduleKey: 'manufacturing' },
    ],
  },
  {
    key: 'accounts',
    label: 'Accounts',
    icon: Landmark,
    children: [
      { id: 'banking', label: 'Balances & Banking' },
      { id: 'accounting', label: 'General Ledger' },
      { id: 'tax', label: 'Tax & FBR IRIS' },
      { id: 'fixed-assets', label: 'Fixed Assets', moduleKey: 'fixedAssets' },
      { id: 'fx', label: 'Multi-Currency FX', moduleKey: 'fx' },
      { id: 'projects-budgets', label: 'Projects & Budgets', moduleKey: 'projects' },
    ],
  },
  { key: 'workforce', label: 'Workforce', icon: Briefcase, directSection: 'workforce-recurring', moduleKey: 'workforce' },
  { key: 'tasks', label: 'Task Center', icon: CheckSquare, directSection: 'governance' },
  { key: 'reports', label: 'Reports Center', icon: FileBarChart2, directSection: 'reports' },
];

export const SECTION_LABELS: Record<AppSection, { group: string; title: string }> = {
  dashboard: { group: 'Overview', title: 'Dashboard' },
  khata: { group: 'Counter Mode', title: 'Fast Counter & Party Ledger' },
  'sales-invoices': { group: 'Sales', title: 'Invoices & Credits' },
  'new-invoice': { group: 'Sales', title: 'New Sales Invoice' },
  'record-receipt': { group: 'Sales', title: 'Record Customer Receipt' },
  'sales-pipeline': { group: 'Sales', title: 'Quotations & Orders' },
  pos: { group: 'Sales', title: 'POS Counter' },
  purchases: { group: 'Purchases', title: 'Supplier Bills & Orders' },
  'new-supplier-bill': { group: 'Purchases', title: 'New Supplier Bill' },
  banking: { group: 'Accounts', title: 'Balances & Banking' },
  masters: { group: 'Directory', title: 'Customers, Suppliers & Products' },
  'price-lists': { group: 'Inventory', title: 'Wholesale Price Lists' },
  warranty: { group: 'Inventory', title: 'Shelf-Warranty & Claims' },
  warehouses: { group: 'Inventory', title: 'Warehouses & Transfers' },
  manufacturing: { group: 'Inventory', title: 'Manufacturing & Import LC' },
  'fixed-assets': { group: 'Accounts', title: 'Fixed Assets Register' },
  'projects-budgets': { group: 'Accounts', title: 'Projects & Budgets' },
  'workforce-recurring': { group: 'Workforce', title: 'Targets, Commissions & Recurring' },
  accounting: { group: 'Accounts', title: 'General Ledger & Journals' },
  tax: { group: 'Accounts', title: 'Tax & FBR IRIS' },
  fx: { group: 'Accounts', title: 'Multi-Currency FX' },
  governance: { group: 'Task Center', title: 'Approvals, Roles & Lock Date' },
  reports: { group: 'Reports Center', title: 'Financial & Business Reports' },
  platform: { group: 'Settings', title: 'Imports, Integrations & Plans' },
  settings: { group: 'Settings', title: 'Smart Modules & Preferences' },
};

export const COMMAND_JUMP_ITEMS: Array<{ section: AppSection; label: string }> = (
  Object.entries(SECTION_LABELS) as Array<[AppSection, { group: string; title: string }]>
).map(([section, meta]) => ({ section, label: `${meta.group} — ${meta.title}` }));

const VALID_SECTIONS = new Set<string>(Object.keys(SECTION_LABELS));

export function normalizeAppSection(raw: string): AppSection {
  return VALID_SECTIONS.has(raw) ? (raw as AppSection) : 'dashboard';
}

export function findMenuKeyForSection(section: AppSection): string | null {
  const match = ERP_NAV_MENUS.find((m) => m.children?.some((c) => c.id === section));

  return match?.key ?? null;
}
