import type { ParseKeys } from 'i18next';
import type { SmartModulesDto } from '../features/settings/smart-settings.api';
import type { AppSection } from './nav-items';

export type NavKey = ParseKeys<'nav'>;

export interface SectionLabel {
  groupKey: NavKey;
  titleKey: NavKey;
  moduleKey?: keyof SmartModulesDto;
}

export const SECTION_LABELS: Record<AppSection, SectionLabel> = {
  dashboard: { groupKey: 'groups.overview', titleKey: 'sections.dashboard' },
  khata: { groupKey: 'groups.sales', titleKey: 'sections.khata', moduleKey: 'divisions' },
  'sales-quotations': { groupKey: 'groups.sales', titleKey: 'sections.sales-quotations' },
  'sales-quotation-workbench': { groupKey: 'groups.sales', titleKey: 'sections.sales-quotation-workbench' },
  'sales-orders': { groupKey: 'groups.sales', titleKey: 'sections.sales-orders' },
  'sales-invoices': { groupKey: 'groups.sales', titleKey: 'sections.sales-invoices' },
  'sales-returns': { groupKey: 'groups.sales', titleKey: 'sections.sales-returns' },
  'sales-receipts': { groupKey: 'groups.sales', titleKey: 'sections.sales-receipts' },
  'sales-customers': { groupKey: 'groups.sales', titleKey: 'sections.sales-customers' },
  'new-invoice': { groupKey: 'groups.sales', titleKey: 'sections.new-invoice' },
  'record-receipt': { groupKey: 'groups.sales', titleKey: 'sections.record-receipt' },
  'sales-pipeline': { groupKey: 'groups.sales', titleKey: 'sections.sales-pipeline' },
  pos: { groupKey: 'groups.sales', titleKey: 'sections.pos', moduleKey: 'pos' },
  'purchase-orders': { groupKey: 'groups.purchases', titleKey: 'sections.purchase-orders' },
  purchases: { groupKey: 'groups.purchases', titleKey: 'sections.purchases' },
  'purchase-payments': { groupKey: 'groups.purchases', titleKey: 'sections.purchase-payments' },
  'purchase-suppliers': { groupKey: 'groups.purchases', titleKey: 'sections.purchase-suppliers' },
  'new-supplier-bill': { groupKey: 'groups.purchases', titleKey: 'sections.new-supplier-bill' },
  banking: { groupKey: 'groups.accounts', titleKey: 'sections.banking' },
  'banking-payments': { groupKey: 'groups.accounts', titleKey: 'sections.banking-payments' },
  'banking-receipts': { groupKey: 'groups.accounts', titleKey: 'sections.banking-receipts' },
  'banking-transfers': { groupKey: 'groups.accounts', titleKey: 'sections.banking-transfers' },
  'banking-contra': { groupKey: 'groups.accounts', titleKey: 'sections.banking-contra' },
  'banking-reconcile': { groupKey: 'groups.accounts', titleKey: 'sections.banking-reconcile' },
  'banking-cheques': { groupKey: 'groups.accounts', titleKey: 'sections.banking-cheques', moduleKey: 'chequePrinting' },
  masters: { groupKey: 'groups.directory', titleKey: 'sections.masters' },
  'inventory-products': { groupKey: 'groups.inventory', titleKey: 'sections.inventory-products' },
  'inventory-adjustments': { groupKey: 'groups.inventory', titleKey: 'sections.inventory-adjustments' },
  'inventory-barcodes': { groupKey: 'groups.inventory', titleKey: 'sections.inventory-barcodes' },
  'price-lists': { groupKey: 'groups.inventory', titleKey: 'sections.price-lists', moduleKey: 'priceLists' },
  warranty: { groupKey: 'groups.inventory', titleKey: 'sections.warranty', moduleKey: 'warranty' },
  warehouses: { groupKey: 'groups.inventory', titleKey: 'sections.warehouses' },
  manufacturing: { groupKey: 'groups.inventory', titleKey: 'sections.manufacturing', moduleKey: 'manufacturing' },
  'fixed-assets': { groupKey: 'groups.accounts', titleKey: 'sections.fixed-assets', moduleKey: 'fixedAssets' },
  'projects-budgets': { groupKey: 'groups.accounts', titleKey: 'sections.projects-budgets', moduleKey: 'projects' },
  'workforce-employees': { groupKey: 'groups.workforce', titleKey: 'sections.workforce-employees', moduleKey: 'workforce' },
  'workforce-targets': { groupKey: 'groups.workforce', titleKey: 'sections.workforce-targets', moduleKey: 'workforce' },
  'workforce-recurring': { groupKey: 'groups.workforce', titleKey: 'sections.workforce-recurring', moduleKey: 'workforce' },
  accounting: { groupKey: 'groups.accounts', titleKey: 'sections.accounting' },
  'accounting-coa': { groupKey: 'groups.settings', titleKey: 'sections.accounting-coa' },
  tax: { groupKey: 'groups.accounts', titleKey: 'sections.tax' },
  fx: { groupKey: 'groups.accounts', titleKey: 'sections.fx', moduleKey: 'fx' },
  governance: { groupKey: 'groups.taskCenter', titleKey: 'sections.governance' },
  reports: { groupKey: 'groups.reportsCenter', titleKey: 'sections.reports' },
  platform: { groupKey: 'groups.settings', titleKey: 'sections.platform' },
  settings: { groupKey: 'groups.settings', titleKey: 'sections.settings' },
};
