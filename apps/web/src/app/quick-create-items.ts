import type { SmartModulesDto } from '../features/settings/smart-settings.api';
import type { AppSection } from './nav-items';
import type { NavKey } from './section-labels';
import type { NavParams } from './nav-params';

export interface QuickCreateItem {
  labelKey: NavKey;
  section: AppSection;
  params?: NavParams;
  moduleKey?: keyof SmartModulesDto;
}

export interface QuickCreateColumn {
  headingKey: NavKey;
  items: QuickCreateItem[];
}

const QUICK_CREATE_COLUMNS: QuickCreateColumn[] = [
  {
    headingKey: 'quickCreate.headings.sales',
    items: [
      { labelKey: 'quickCreate.items.newInvoice', section: 'new-invoice' },
      { labelKey: 'quickCreate.items.recordReceipt', section: 'record-receipt' },
      { labelKey: 'quickCreate.items.newQuoteOrder', section: 'sales-quotation-workbench' },
      { labelKey: 'quickCreate.items.returnClaim', section: 'sales-invoices', params: { action: 'credit' } },
      { labelKey: 'quickCreate.items.newCustomer', section: 'sales-customers', params: { action: 'new' } },
    ],
  },
  {
    headingKey: 'quickCreate.headings.purchases',
    items: [
      { labelKey: 'quickCreate.items.newSupplierBill', section: 'new-supplier-bill' },
      { labelKey: 'quickCreate.items.paySupplier', section: 'purchases', params: { action: 'pay' } },
      { labelKey: 'quickCreate.items.newSupplier', section: 'purchase-suppliers', params: { action: 'new' } },
    ],
  },
  {
    headingKey: 'quickCreate.headings.inventory',
    items: [
      { labelKey: 'quickCreate.items.newProduct', section: 'inventory-products', params: { action: 'new' } },
      { labelKey: 'quickCreate.items.newPriceList', section: 'price-lists', params: { action: 'new' }, moduleKey: 'priceLists' },
      { labelKey: 'quickCreate.items.transferStock', section: 'warehouses', params: { action: 'new' } },
      { labelKey: 'quickCreate.items.logWarrantyClaim', section: 'khata', params: { action: 'new' }, moduleKey: 'warranty' },
    ],
  },
  {
    headingKey: 'quickCreate.headings.accounts',
    items: [
      { labelKey: 'quickCreate.items.manualJournal', section: 'accounting', params: { action: 'new' } },
      { labelKey: 'quickCreate.items.newBankAccount', section: 'banking', params: { action: 'new' } },
      { labelKey: 'quickCreate.items.importCsv', section: 'settings', params: { settingsTab: 'import-plan' } },
    ],
  },
];

export function getQuickCreateColumns(modules: SmartModulesDto): QuickCreateColumn[] {
  return QUICK_CREATE_COLUMNS.map((col) => ({
    headingKey: col.headingKey,
    items: col.items.filter((item) => !item.moduleKey || modules[item.moduleKey]),
  })).filter((col) => col.items.length > 0);
}
