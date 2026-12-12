import {
  BookUser,
  FileBarChart2,
  Landmark,
  LayoutDashboard,
  Package,
  ReceiptText,
  ShoppingBag,
  Store,
  type LucideIcon,
} from 'lucide-react';
import type { SmartModulesDto } from '../features/settings/smart-settings.api';
import { SECTION_LABELS, type NavKey } from './section-labels';

export type { NavActionValue, NavigateFn, NavParams, StockFilterValue } from './nav-params';
export { SECTION_LABELS, type NavKey, type SectionLabel } from './section-labels';
export { getQuickCreateColumns, type QuickCreateColumn, type QuickCreateItem } from './quick-create-items';

export type AppSection =
  | 'dashboard'
  | 'khata'
  | 'sales-quotations'
  | 'sales-quotation-workbench'
  | 'sales-orders'
  | 'sales-invoices'
  | 'sales-all'
  | 'sales-returns'
  | 'sales-receipts'
  | 'sales-customers'
  | 'new-invoice'
  | 'record-receipt'
  | 'pos'
  | 'purchase-orders'
  | 'purchases'
  | 'purchases-all'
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
  | 'settings';

export interface ErpSubItem {
  id: AppSection;
  labelKey: NavKey;
  moduleKey?: keyof SmartModulesDto;
  showRiskBadge?: boolean;
}

export interface ErpMenuGroup {
  key: string;
  labelKey: NavKey;
  icon: LucideIcon;
  directSection?: AppSection;
  moduleKey?: keyof SmartModulesDto;
  children?: ErpSubItem[];
}

export const ERP_NAV_MENUS: ErpMenuGroup[] = [
  { key: 'dashboard', labelKey: 'menus.dashboard', icon: LayoutDashboard, directSection: 'dashboard' },
  { key: 'pos', labelKey: 'menus.pos', icon: Store, directSection: 'pos', moduleKey: 'pos' },
  {
    key: 'sales',
    labelKey: 'menus.sales',
    icon: ReceiptText,
    children: [
      { id: 'sales-invoices', labelKey: 'items.sales-invoices' },
      { id: 'sales-receipts', labelKey: 'items.sales-receipts' },
      { id: 'sales-returns', labelKey: 'items.sales-returns' },
      { id: 'sales-all', labelKey: 'items.sales-all' },
      { id: 'sales-quotations', labelKey: 'items.sales-quotations', moduleKey: 'quotations' },
      { id: 'sales-orders', labelKey: 'items.sales-orders', moduleKey: 'orders' },
    ],
  },
  {
    key: 'purchases',
    labelKey: 'menus.purchases',
    icon: ShoppingBag,
    children: [
      { id: 'purchases', labelKey: 'items.purchases' },
      { id: 'purchase-payments', labelKey: 'items.purchase-payments' },
      { id: 'purchases-all', labelKey: 'items.purchases-all' },
      { id: 'purchase-orders', labelKey: 'items.purchase-orders', moduleKey: 'purchaseOrders' },
    ],
  },
  {
    key: 'inventory',
    labelKey: 'menus.inventory',
    icon: Package,
    children: [
      { id: 'inventory-products', labelKey: 'items.inventory-products' },
      { id: 'warehouses', labelKey: 'items.warehouses' },
      { id: 'inventory-adjustments', labelKey: 'items.inventory-adjustments' },
      { id: 'price-lists', labelKey: 'items.price-lists', moduleKey: 'priceLists' },
      { id: 'warranty', labelKey: 'items.warranty', moduleKey: 'warranty', showRiskBadge: true },
      { id: 'manufacturing', labelKey: 'items.manufacturing', moduleKey: 'manufacturing' },
    ],
  },
  {
    key: 'khata',
    labelKey: 'menus.khata',
    icon: BookUser,
    children: [
      { id: 'khata', labelKey: 'items.khata' },
      { id: 'purchase-suppliers', labelKey: 'items.purchase-suppliers' },
    ],
  },
  {
    key: 'accounts',
    labelKey: 'menus.accounts',
    icon: Landmark,
    children: [
      { id: 'banking', labelKey: 'items.banking' },
      { id: 'accounting', labelKey: 'items.accounting' },
      { id: 'accounting-coa', labelKey: 'items.accounting-coa' },
      { id: 'tax', labelKey: 'items.tax' },
      { id: 'banking-cheques', labelKey: 'items.banking-cheques', moduleKey: 'pdc' },
      { id: 'fx', labelKey: 'items.fx', moduleKey: 'fx' },
      { id: 'fixed-assets', labelKey: 'items.fixed-assets', moduleKey: 'fixedAssets' },
      { id: 'projects-budgets', labelKey: 'items.projects-budgets', moduleKey: 'projects' },
      { id: 'workforce-employees', labelKey: 'items.workforce-employees', moduleKey: 'workforce' },
    ],
  },
  { key: 'reports', labelKey: 'menus.reports', icon: FileBarChart2, directSection: 'reports' },
];

const VALID_SECTIONS = new Set<string>(Object.keys(SECTION_LABELS));

export function normalizeAppSection(raw: string): AppSection {
  return VALID_SECTIONS.has(raw) ? (raw as AppSection) : 'dashboard';
}

const SUBSECTION_HIGHLIGHT_MAP: Partial<Record<AppSection, AppSection>> = {
  'sales-quotation-workbench': 'sales-quotations',
  'new-invoice': 'sales-invoices',
  'record-receipt': 'sales-receipts',
  'new-supplier-bill': 'purchases',
  'sales-customers': 'khata',
  'inventory-barcodes': 'inventory-products',
  'banking-payments': 'banking',
  'banking-receipts': 'banking',
  'banking-transfers': 'banking',
  'banking-contra': 'banking',
  'banking-reconcile': 'banking',
  'workforce-targets': 'workforce-employees',
  'workforce-recurring': 'workforce-employees',
};

export function resolveNavHighlightSection(section: AppSection): AppSection {
  return SUBSECTION_HIGHLIGHT_MAP[section] ?? section;
}

export function findMenuKeyForSection(section: AppSection): string | null {
  const effective = resolveNavHighlightSection(section);
  const match = ERP_NAV_MENUS.find((m) => m.children?.some((c) => c.id === effective));

  return match?.key ?? null;
}
