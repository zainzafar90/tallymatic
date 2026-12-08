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
  | 'sales-returns'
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
  {
    key: 'sales',
    labelKey: 'menus.sales',
    icon: ReceiptText,
    children: [
      { id: 'sales-quotations', labelKey: 'items.sales-quotations' },
      { id: 'sales-orders', labelKey: 'items.sales-orders' },
      { id: 'sales-invoices', labelKey: 'items.sales-invoices' },
      { id: 'sales-returns', labelKey: 'items.sales-returns' },
      { id: 'sales-receipts', labelKey: 'items.sales-receipts' },
      { id: 'sales-customers', labelKey: 'items.sales-customers' },
      { id: 'khata', labelKey: 'items.khata', moduleKey: 'divisions' },
      { id: 'pos', labelKey: 'items.pos', moduleKey: 'pos' },
    ],
  },
  {
    key: 'purchases',
    labelKey: 'menus.purchases',
    icon: ShoppingBag,
    children: [
      { id: 'purchase-orders', labelKey: 'items.purchase-orders' },
      { id: 'purchases', labelKey: 'items.purchases' },
      { id: 'purchase-payments', labelKey: 'items.purchase-payments' },
      { id: 'purchase-suppliers', labelKey: 'items.purchase-suppliers' },
    ],
  },
  {
    key: 'inventory',
    labelKey: 'menus.inventory',
    icon: Package,
    children: [
      { id: 'inventory-products', labelKey: 'items.inventory-products' },
      { id: 'price-lists', labelKey: 'items.price-lists', moduleKey: 'priceLists' },
      { id: 'inventory-adjustments', labelKey: 'items.inventory-adjustments' },
      { id: 'inventory-barcodes', labelKey: 'items.inventory-barcodes' },
      { id: 'warehouses', labelKey: 'items.warehouses' },
      { id: 'warranty', labelKey: 'items.warranty', moduleKey: 'warranty', showRiskBadge: true },
      { id: 'manufacturing', labelKey: 'items.manufacturing', moduleKey: 'manufacturing' },
    ],
  },
  {
    key: 'accounts',
    labelKey: 'menus.accounts',
    icon: Landmark,
    children: [
      { id: 'banking', labelKey: 'items.banking' },
      { id: 'banking-payments', labelKey: 'items.banking-payments' },
      { id: 'banking-receipts', labelKey: 'items.banking-receipts' },
      { id: 'banking-transfers', labelKey: 'items.banking-transfers' },
      { id: 'banking-contra', labelKey: 'items.banking-contra' },
      { id: 'banking-reconcile', labelKey: 'items.banking-reconcile' },
      { id: 'banking-cheques', labelKey: 'items.banking-cheques', moduleKey: 'chequePrinting' },
      { id: 'accounting', labelKey: 'items.accounting' },
      { id: 'tax', labelKey: 'items.tax' },
      { id: 'fixed-assets', labelKey: 'items.fixed-assets', moduleKey: 'fixedAssets' },
      { id: 'fx', labelKey: 'items.fx', moduleKey: 'fx' },
      { id: 'projects-budgets', labelKey: 'items.projects-budgets', moduleKey: 'projects' },
    ],
  },
  {
    key: 'workforce',
    labelKey: 'menus.workforce',
    icon: Briefcase,
    moduleKey: 'workforce',
    children: [
      { id: 'workforce-employees', labelKey: 'items.workforce-employees' },
      { id: 'workforce-targets', labelKey: 'items.workforce-targets' },
      { id: 'workforce-recurring', labelKey: 'items.workforce-recurring' },
    ],
  },
  { key: 'tasks', labelKey: 'menus.tasks', icon: CheckSquare, directSection: 'governance' },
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
  'sales-pipeline': 'sales-orders',
  'new-supplier-bill': 'purchases',
  'accounting-coa': 'accounting',
};

export function resolveNavHighlightSection(section: AppSection): AppSection {
  return SUBSECTION_HIGHLIGHT_MAP[section] ?? section;
}

export function findMenuKeyForSection(section: AppSection): string | null {
  const effective = resolveNavHighlightSection(section);
  const match = ERP_NAV_MENUS.find((m) => m.children?.some((c) => c.id === effective));

  return match?.key ?? null;
}
