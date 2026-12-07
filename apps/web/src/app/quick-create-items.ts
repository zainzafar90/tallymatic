import type { SmartModulesDto } from '../features/settings/smart-settings.api';
import type { AppSection } from './nav-items';
import type { NavParams } from './nav-params';

export interface QuickCreateItem {
  label: string;
  section: AppSection;
  params?: NavParams;
  moduleKey?: keyof SmartModulesDto;
}

export interface QuickCreateColumn {
  heading: string;
  items: QuickCreateItem[];
}

const QUICK_CREATE_COLUMNS: QuickCreateColumn[] = [
  {
    heading: 'Sales',
    items: [
      { label: 'New Sales Invoice (SI)', section: 'new-invoice' },
      { label: 'Record Customer Receipt (SR)', section: 'record-receipt' },
      { label: 'New Quotation / Order', section: 'sales-pipeline', params: { action: 'new' } },
      { label: 'New Customer', section: 'sales-customers', params: { action: 'new' } },
    ],
  },
  {
    heading: 'Purchases',
    items: [
      { label: 'New Supplier Bill (VI)', section: 'new-supplier-bill' },
      { label: 'Pay Supplier (VP / WHT)', section: 'purchases', params: { action: 'pay' } },
      { label: 'New Supplier', section: 'purchase-suppliers', params: { action: 'new' } },
    ],
  },
  {
    heading: 'Inventory',
    items: [
      { label: 'New Product / SKU', section: 'inventory-products', params: { action: 'new' } },
      { label: 'New Price List', section: 'price-lists', params: { action: 'new' }, moduleKey: 'priceLists' },
      { label: 'Transfer Stock', section: 'warehouses', params: { action: 'new' } },
      { label: 'Log Warranty Claim', section: 'khata', params: { action: 'new' }, moduleKey: 'warranty' },
    ],
  },
  {
    heading: 'Accounts',
    items: [
      { label: 'Manual Journal (JV)', section: 'accounting', params: { action: 'new' } },
      { label: 'New Bank / Cash Account', section: 'banking', params: { action: 'new' } },
      { label: 'Import CSV Data', section: 'platform' },
    ],
  },
];

export function getQuickCreateColumns(modules: SmartModulesDto): QuickCreateColumn[] {
  return QUICK_CREATE_COLUMNS.map((col) => ({
    heading: col.heading,
    items: col.items.filter((item) => !item.moduleKey || modules[item.moduleKey]),
  })).filter((col) => col.items.length > 0);
}
