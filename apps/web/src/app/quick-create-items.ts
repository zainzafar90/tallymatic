import { hasSessionPermission, type SessionResponse } from '../features/auth/auth.api';
import type { SmartModulesDto } from '../features/settings/smart-settings.api';
import type { AppSection } from './nav-items';
import type { NavKey } from './section-labels';
import type { NavParams } from './nav-params';

export interface QuickCreateItem {
  labelKey: NavKey;
  section: AppSection;
  params?: NavParams;
  moduleKey?: keyof SmartModulesDto;
  permission?: readonly [string, string];
  requiresCostAccess?: boolean;
}

export interface QuickCreateColumn {
  headingKey: NavKey;
  items: QuickCreateItem[];
}

const QUICK_CREATE_COLUMNS: QuickCreateColumn[] = [
  {
    headingKey: 'quickCreate.headings.sales',
    items: [
      { labelKey: 'quickCreate.items.newInvoice', section: 'new-invoice', permission: ['sales_invoices', 'add'] },
      { labelKey: 'quickCreate.items.recordReceipt', section: 'record-receipt', permission: ['tranche_receipts', 'add'] },
      { labelKey: 'quickCreate.items.newQuoteOrder', section: 'sales-quotation-workbench', permission: ['sales_quotations', 'add'] },
      { labelKey: 'quickCreate.items.returnClaim', section: 'sales-invoices', params: { action: 'credit' }, permission: ['sales_credits', 'add'] },
      { labelKey: 'quickCreate.items.newCustomer', section: 'sales-customers', params: { action: 'new' }, permission: ['customers', 'add'] },
    ],
  },
  {
    headingKey: 'quickCreate.headings.purchases',
    items: [
      { labelKey: 'quickCreate.items.newSupplierBill', section: 'new-supplier-bill', permission: ['supplier_bills', 'add'], requiresCostAccess: true },
      { labelKey: 'quickCreate.items.paySupplier', section: 'purchases', params: { action: 'pay' }, permission: ['supplier_payments', 'add'], requiresCostAccess: true },
      { labelKey: 'quickCreate.items.newSupplier', section: 'purchase-suppliers', params: { action: 'new' }, permission: ['suppliers', 'add'] },
    ],
  },
  {
    headingKey: 'quickCreate.headings.inventory',
    items: [
      { labelKey: 'quickCreate.items.newProduct', section: 'inventory-products', params: { action: 'new' }, permission: ['products', 'add'] },
      { labelKey: 'quickCreate.items.newPriceList', section: 'price-lists', params: { action: 'new' }, moduleKey: 'priceLists', permission: ['products', 'modify'] },
      { labelKey: 'quickCreate.items.transferStock', section: 'warehouses', params: { action: 'new' }, permission: ['stock_transfers', 'add'] },
      { labelKey: 'quickCreate.items.logWarrantyClaim', section: 'khata', params: { action: 'new' }, moduleKey: 'warranty', permission: ['customer_claims', 'add'] },
    ],
  },
  {
    headingKey: 'quickCreate.headings.accounts',
    items: [
      { labelKey: 'quickCreate.items.manualJournal', section: 'accounting', params: { action: 'new' }, permission: ['manual_journals', 'add'] },
      { labelKey: 'quickCreate.items.newBankAccount', section: 'banking', params: { action: 'new' }, permission: ['bank_accounts', 'add'] },
      { labelKey: 'quickCreate.items.importCsv', section: 'settings', params: { settingsTab: 'import-plan' }, permission: ['data_migration', 'import'] },
    ],
  },
];

export function getQuickCreateColumns(modules: SmartModulesDto, session?: SessionResponse | null): QuickCreateColumn[] {
  const canViewCost = !session || session.isOrgAdmin || session.actorRole === 'owner' || session.canViewCost !== false;

  return QUICK_CREATE_COLUMNS.map((col) => ({
    headingKey: col.headingKey,
    items: col.items.filter(
      (item) =>
        (!item.moduleKey || modules[item.moduleKey]) &&
        (!item.requiresCostAccess || canViewCost) &&
        (!session || !item.permission || hasSessionPermission(session, item.permission[0], item.permission[1]))
    ),
  })).filter((col) => col.items.length > 0);
}
