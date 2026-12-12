import type { SmartModulesConfig, SmartPreferencesConfig } from '@tezaccount/db';
import { DOCUMENT_PRINT_DEFAULTS, REPORT_ENGINES } from '@tezaccount/shared';

export const MAX_FAVOURITES = 80;
export const VALID_REPORT_ENGINE_IDS = new Set(REPORT_ENGINES.map((e) => e.id));

export const LEGACY_FAVOURITE_REMAP: Record<string, string> = {
  'party_statement:Customer Statement': 'party_statements:Customer Balances Statement',
  'party_statement:Customer Statement (Invoice Detail)': 'party_statements:Customer Balances Statement',
  'party_statement:Supplier Statement': 'party_statements:Supplier Balances Statement',
  'party_statement:Combined Account Statement (Invoice Detail)': 'party_statements:Combined Account Balances Summary',
  'serial_batch_warranty:Product Stock (By Location / Batch)': 'inventory_valuation:Product Stock (By Location / Batch)',
  'serial_batch_warranty:Shelf-Warranty Expiry & RMA': 'warranty_claims_rma:Expiring Supplier Shelf-Warranty Stock',
  'inventory_valuation:Stock Valuation': 'inventory_valuation:Stock Valuation (By Location)',
  'financial_statements:Profit & Loss': 'financial_statements:Profit & Loss Account',
  'receivables_aging:Customers Balances Summary': 'party_statements:Customer Balances Statement',
  'business_unit_settlement:Division Open Receivables & Aging': 'business_unit_settlement:Division Cashbox & Tranche Settlement',
};

export const DEFAULT_SMART_MODULES: SmartModulesConfig = {
  divisions: true,
  warranty: true,
  priceLists: true,
  chequePrinting: true,
  workforce: true,
  pos: false,
  projects: false,
  manufacturing: false,
  fixedAssets: false,
  fx: false,
  quotations: true,
  orders: true,
  purchaseOrders: true,
  pdc: true,
};

export const DEFAULT_SMART_PREFERENCES: SmartPreferencesConfig = {
  ...DOCUMENT_PRINT_DEFAULTS,
  defaultInvoiceTemplate: 'mini',
  warnOnOversale: true,
  roundOffSales: false,
  dateFormat: 'dd-mm-yyyy',
  zeroCreditLimitPolicy: 'unlimited',
  allowPosCreditSales: true,
};

export const DEFAULT_FAVOURITE_REPORTS: string[] = [
  'sales_register:Sale Invoices/Credits (By Date)',
  'party_statements:Customer Balances Statement',
  'party_statements:Supplier Balances Statement',
  'receivables_aging:Aged Debtors Summary',
  'party_statements:Combined Account Balances Summary',
  'inventory_valuation:Stock Valuation (By Location)',
  'inventory_valuation:Product Stock (By Location / Batch)',
  'inventory_valuation:Out of Stock',
  'inventory_valuation:Low Stock',
  'inventory_valuation:Price List',
  'financial_statements:Trial Balance',
  'financial_statements:Profit & Loss Account',
  'business_unit_settlement:Division Cashbox & Tranche Settlement',
  'warranty_claims_rma:Expiring Supplier Shelf-Warranty Stock',
  'governance_audit:Log List Report',
];
