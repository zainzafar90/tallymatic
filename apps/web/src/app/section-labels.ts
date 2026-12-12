import type { ParseKeys } from 'i18next';
import type { SmartModulesDto } from '../features/settings/smart-settings.api';
import type { AppSection } from './nav-items';

export type NavKey = ParseKeys<'nav'>;

export interface SectionLabel {
  groupKey: NavKey;
  titleKey: NavKey;
  moduleKey?: keyof SmartModulesDto;
  viewResources?: readonly string[];
}

const BANKING_RESOURCES = ['bank_accounts', 'bank_transfers', 'expense_vouchers', 'other_receipts', 'contra_payments', 'bank_reconciliation'] as const;

export const SECTION_LABELS: Record<AppSection, SectionLabel> = {
  dashboard: { groupKey: 'groups.overview', titleKey: 'sections.dashboard' },
  khata: { groupKey: 'groups.khata', titleKey: 'sections.khata', viewResources: ['sales_invoices', 'tranche_receipts', 'combined_statements'] },
  'sales-quotations': { groupKey: 'groups.sales', titleKey: 'sections.sales-quotations', moduleKey: 'quotations', viewResources: ['sales_quotations'] },
  'sales-quotation-workbench': { groupKey: 'groups.sales', titleKey: 'sections.sales-quotation-workbench', viewResources: ['sales_quotations', 'sales_orders'] },
  'sales-orders': { groupKey: 'groups.sales', titleKey: 'sections.sales-orders', moduleKey: 'orders', viewResources: ['sales_orders'] },
  'sales-invoices': { groupKey: 'groups.sales', titleKey: 'sections.sales-invoices', viewResources: ['sales_invoices'] },
  'sales-all': { groupKey: 'groups.sales', titleKey: 'sections.sales-all', viewResources: ['sales_invoices', 'sales_credits', 'tranche_receipts'] },
  'purchases-all': { groupKey: 'groups.purchases', titleKey: 'sections.purchases-all', viewResources: ['supplier_bills', 'supplier_credits', 'supplier_payments'] },
  'sales-returns': { groupKey: 'groups.sales', titleKey: 'sections.sales-returns', viewResources: ['sales_credits'] },
  'sales-receipts': { groupKey: 'groups.sales', titleKey: 'sections.sales-receipts', viewResources: ['tranche_receipts'] },
  'sales-customers': { groupKey: 'groups.khata', titleKey: 'sections.sales-customers', viewResources: ['customers'] },
  'new-invoice': { groupKey: 'groups.sales', titleKey: 'sections.new-invoice', viewResources: ['sales_invoices'] },
  'record-receipt': { groupKey: 'groups.sales', titleKey: 'sections.record-receipt', viewResources: ['tranche_receipts'] },
  pos: { groupKey: 'groups.overview', titleKey: 'sections.pos', moduleKey: 'pos', viewResources: ['pos_counter'] },
  'purchase-orders': { groupKey: 'groups.purchases', titleKey: 'sections.purchase-orders', moduleKey: 'purchaseOrders', viewResources: ['purchase_orders'] },
  purchases: { groupKey: 'groups.purchases', titleKey: 'sections.purchases', viewResources: ['supplier_bills', 'supplier_credits'] },
  'purchase-payments': { groupKey: 'groups.purchases', titleKey: 'sections.purchase-payments', viewResources: ['supplier_payments'] },
  'purchase-suppliers': { groupKey: 'groups.khata', titleKey: 'sections.purchase-suppliers', viewResources: ['suppliers'] },
  'new-supplier-bill': { groupKey: 'groups.purchases', titleKey: 'sections.new-supplier-bill', viewResources: ['supplier_bills'] },
  banking: { groupKey: 'groups.accounts', titleKey: 'sections.banking', viewResources: BANKING_RESOURCES },
  'banking-payments': { groupKey: 'groups.accounts', titleKey: 'sections.banking-payments', viewResources: BANKING_RESOURCES },
  'banking-receipts': { groupKey: 'groups.accounts', titleKey: 'sections.banking-receipts', viewResources: BANKING_RESOURCES },
  'banking-transfers': { groupKey: 'groups.accounts', titleKey: 'sections.banking-transfers', viewResources: BANKING_RESOURCES },
  'banking-contra': { groupKey: 'groups.accounts', titleKey: 'sections.banking-contra', viewResources: BANKING_RESOURCES },
  'banking-reconcile': { groupKey: 'groups.accounts', titleKey: 'sections.banking-reconcile', viewResources: BANKING_RESOURCES },
  'banking-cheques': { groupKey: 'groups.accounts', titleKey: 'sections.banking-cheques', moduleKey: 'pdc', viewResources: ['pdc_receivable', 'pdc_payable', 'cheque_books'] },
  'inventory-products': { groupKey: 'groups.inventory', titleKey: 'sections.inventory-products', viewResources: ['products'] },
  'inventory-adjustments': { groupKey: 'groups.inventory', titleKey: 'sections.inventory-adjustments', viewResources: ['opening_stock', 'stock_adjust_in', 'stock_adjust_out'] },
  'inventory-barcodes': { groupKey: 'groups.inventory', titleKey: 'sections.inventory-barcodes', viewResources: ['barcode_labels'] },
  'price-lists': { groupKey: 'groups.inventory', titleKey: 'sections.price-lists', moduleKey: 'priceLists', viewResources: ['products'] },
  warranty: { groupKey: 'groups.inventory', titleKey: 'sections.warranty', moduleKey: 'warranty', viewResources: ['customer_claims', 'shelf_alerts', 'quarantine_stock', 'supplier_rma'] },
  warehouses: { groupKey: 'groups.inventory', titleKey: 'sections.warehouses', viewResources: ['warehouses', 'stock_transfers'] },
  manufacturing: { groupKey: 'groups.inventory', titleKey: 'sections.manufacturing', moduleKey: 'manufacturing', viewResources: ['boms', 'assembly_jobs', 'lc_register', 'landed_cost_vouchers'] },
  'fixed-assets': { groupKey: 'groups.accounts', titleKey: 'sections.fixed-assets', moduleKey: 'fixedAssets', viewResources: ['asset_register', 'depreciation_runs', 'asset_disposals', 'asset_reports'] },
  'projects-budgets': { groupKey: 'groups.accounts', titleKey: 'sections.projects-budgets', moduleKey: 'projects', viewResources: ['project_master', 'project_expenses', 'budget_plans', 'budget_variance'] },
  'workforce-employees': { groupKey: 'groups.accounts', titleKey: 'sections.workforce-employees', moduleKey: 'workforce', viewResources: ['employees'] },
  'workforce-targets': { groupKey: 'groups.accounts', titleKey: 'sections.workforce-targets', moduleKey: 'workforce', viewResources: ['sales_targets', 'commissions'] },
  'workforce-recurring': { groupKey: 'groups.accounts', titleKey: 'sections.workforce-recurring', moduleKey: 'workforce', viewResources: ['recurring_templates', 'missed_recurrence'] },
  accounting: { groupKey: 'groups.accounts', titleKey: 'sections.accounting', viewResources: ['manual_journals', 'gl_daybook', 'trial_balance'] },
  'accounting-coa': { groupKey: 'groups.accounts', titleKey: 'sections.accounting-coa', viewResources: ['coa_nominals'] },
  tax: { groupKey: 'groups.accounts', titleKey: 'sections.tax', viewResources: ['tax_rates', 'tax_regions', 'wht_remittances', 'iris_annex_j', 'iris_annex_h1', 'tax_return_export'] },
  fx: { groupKey: 'groups.accounts', titleKey: 'sections.fx', moduleKey: 'fx', viewResources: ['currencies_fx', 'fx_revaluation'] },
  governance: { groupKey: 'groups.taskCenter', titleKey: 'sections.governance', viewResources: ['task_center', 'roles_rbac', 'user_policies', 'approvals_config'] },
  reports: { groupKey: 'groups.reportsCenter', titleKey: 'sections.reports', viewResources: ['general_reports', 'trial_balance', 'sales_reports', 'purchase_reports', 'inventory_reports', 'bank_reports', 'analytical_reports', 'cash_accounting'] },
  settings: { groupKey: 'groups.settings', titleKey: 'sections.settings', viewResources: ['org_profile', 'branches', 'roles_rbac', 'user_policies', 'fiscal_mode', 'tax_rates', 'currencies_fx', 'audit_log'] },
};
