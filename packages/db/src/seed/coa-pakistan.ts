import type { AccountCategory } from '@tezaccount/shared';

export interface SeedAccount {
  code: string;
  name: string;
  category: AccountCategory;
  sectionCode: string;
  sectionName: string;
  isBankOrCash?: boolean;
  isControlAccount?: boolean;
  isSystemAccount?: boolean;
  allowOverdraft?: boolean;
}

/* Standard 6-digit Chart of Accounts seed for Pakistan trading businesses */
export const DEFAULT_COA_ACCOUNTS: SeedAccount[] = [
  { code: '110101', name: 'Accruals', category: 'liability', sectionCode: '1101', sectionName: 'Current Accruals' },
  { code: '110102', name: 'Manufacturing Labor & Overhead Applied', category: 'liability', sectionCode: '1101', sectionName: 'Current Accruals' },
  { code: '110103', name: 'Commissions Payable', category: 'liability', sectionCode: '1101', sectionName: 'Current Accruals' },
  { code: '120101', name: 'Trade Creditors', category: 'liability', sectionCode: '1201', sectionName: 'Accounts Payable', isControlAccount: true, isSystemAccount: true },
  { code: '120201', name: 'LC Liability / Import Payables', category: 'liability', sectionCode: '1202', sectionName: 'Import Finance' },
  { code: '120202', name: 'Landed Cost Clearing Payable', category: 'liability', sectionCode: '1202', sectionName: 'Import Finance' },
  { code: '120301', name: 'General Sales Tax', category: 'liability', sectionCode: '1203', sectionName: 'Tax Control', isSystemAccount: true },
  { code: '120302', name: 'Additional Sales Tax (ADT)', category: 'liability', sectionCode: '1203', sectionName: 'Tax Control', isSystemAccount: true },
  { code: '120303', name: 'Federal Excise Duty (FED)', category: 'liability', sectionCode: '1203', sectionName: 'Tax Control', isSystemAccount: true },
  { code: '120401', name: 'WHT Deductions', category: 'liability', sectionCode: '1204', sectionName: 'Withholding Taxes', isSystemAccount: true },
  { code: '120501', name: 'Customer Advances', category: 'liability', sectionCode: '1205', sectionName: 'Customer Deposits', isControlAccount: true, isSystemAccount: true },
  { code: '120990', name: 'Inter-Division Clearing Payable', category: 'liability', sectionCode: '1209', sectionName: 'Division Clearing', isSystemAccount: true },

  { code: '210101', name: 'Equipment & Fixtures', category: 'asset', sectionCode: '2101', sectionName: 'Fixed Assets' },
  { code: '210199', name: 'Accumulated Depreciation', category: 'asset', sectionCode: '2101', sectionName: 'Fixed Assets' },
  { code: '230101', name: 'Stock', category: 'asset', sectionCode: '2301', sectionName: 'Inventory', isControlAccount: true, isSystemAccount: true },
  { code: '230102', name: 'Quarantine / Claim Stock', category: 'asset', sectionCode: '2301', sectionName: 'Inventory', isControlAccount: true, isSystemAccount: true },
  { code: '230103', name: 'Supplier RMA Receivable', category: 'asset', sectionCode: '2301', sectionName: 'Inventory', isSystemAccount: true },
  { code: '230104', name: 'Work in Progress (WIP)', category: 'asset', sectionCode: '2301', sectionName: 'Inventory' },
  { code: '230201', name: 'Debtors', category: 'asset', sectionCode: '2302', sectionName: 'Accounts Receivable', isControlAccount: true, isSystemAccount: true },
  { code: '230401', name: 'Customer WHT Advance', category: 'asset', sectionCode: '2304', sectionName: 'Tax Receivables', isSystemAccount: true },
  { code: '230501', name: 'LC Margin Deposits', category: 'asset', sectionCode: '2305', sectionName: 'Deposits & Prepayments' },
  { code: '230801', name: 'PKR Contra Clearing Account', category: 'asset', sectionCode: '2308', sectionName: 'Clearing Accounts', isSystemAccount: true },
  { code: '230901', name: 'Cash on hand', category: 'asset', sectionCode: '2309', sectionName: 'Cash & Bank', isBankOrCash: true, isSystemAccount: true, allowOverdraft: false },
  { code: '230902', name: 'Current account 1', category: 'asset', sectionCode: '2309', sectionName: 'Cash & Bank', isBankOrCash: true, allowOverdraft: true },
  { code: '230903', name: 'Current account 2', category: 'asset', sectionCode: '2309', sectionName: 'Cash & Bank', isBankOrCash: true, allowOverdraft: true },
  { code: '230904', name: 'Savings account 1', category: 'asset', sectionCode: '2309', sectionName: 'Cash & Bank', isBankOrCash: true, allowOverdraft: true },
  { code: '230990', name: 'Inter-Division Clearing Receivable', category: 'asset', sectionCode: '2309', sectionName: 'Division Clearing', isSystemAccount: true },

  { code: '310101', name: 'Owner Capital', category: 'equity', sectionCode: '3101', sectionName: 'Capital' },
  { code: '310201', name: 'General Reserves', category: 'equity', sectionCode: '3102', sectionName: 'Reserves & Retained Earnings', isSystemAccount: true },

  { code: '410101', name: 'Sales of Product Income', category: 'income', sectionCode: '4101', sectionName: 'Sales Revenue', isSystemAccount: true },
  { code: '410102', name: 'Sales Returns & Allowances', category: 'income', sectionCode: '4101', sectionName: 'Sales Revenue', isSystemAccount: true },
  { code: '410201', name: 'FX Realized Gain', category: 'income', sectionCode: '4102', sectionName: 'Other Income' },
  { code: '410202', name: 'Gain on Disposal of Fixed Assets', category: 'income', sectionCode: '4102', sectionName: 'Other Income' },
  { code: '410203', name: 'FX Unrealized Gain', category: 'income', sectionCode: '4102', sectionName: 'Other Income' },

  { code: '510201', name: 'Supplies and materials', category: 'expense', sectionCode: '5102', sectionName: 'Cost of Sales', isSystemAccount: true },
  { code: '510205', name: 'Cost of Goods Sold', category: 'expense', sectionCode: '5102', sectionName: 'Cost of Sales', isSystemAccount: true },
  { code: '510206', name: 'Manufacturing Wastage & Scrap Loss', category: 'expense', sectionCode: '5102', sectionName: 'Cost of Sales' },
  { code: '510301', name: 'Warranty & Unrecoverable Claim Loss', category: 'expense', sectionCode: '5103', sectionName: 'Warranty & Claims', isSystemAccount: true },
  { code: '610101', name: 'Sales Commissions Expense', category: 'expense', sectionCode: '6101', sectionName: 'Selling Expenses' },
  { code: '610206', name: 'Postage', category: 'expense', sectionCode: '6102', sectionName: 'Shipping, Freight and Delivery' },
  { code: '710101', name: 'Shop Rent & Utilities', category: 'expense', sectionCode: '7101', sectionName: 'Operating Expenses' },
  { code: '711405', name: 'Refreshments', category: 'expense', sectionCode: '7114', sectionName: 'Entertainment' },
  { code: '712101', name: 'Miscellaneous Expense', category: 'expense', sectionCode: '7121', sectionName: 'Miscellaneous Expense' },
  { code: '711901', name: 'Office Machine Maintenance', category: 'expense', sectionCode: '7119', sectionName: 'Repairs & Maintenance' },
  { code: '712001', name: 'Depreciation Expense', category: 'expense', sectionCode: '7120', sectionName: 'Depreciation' },
  { code: '712002', name: 'Loss on Disposal of Fixed Assets', category: 'expense', sectionCode: '7120', sectionName: 'Depreciation' },
  { code: '713001', name: 'Bank & LC Commission Charges', category: 'expense', sectionCode: '7130', sectionName: 'Finance & Bank Charges' },
  { code: '719001', name: 'FX Realized Loss', category: 'expense', sectionCode: '7190', sectionName: 'FX Expenses' },
  { code: '719002', name: 'FX Unrealized Loss', category: 'expense', sectionCode: '7190', sectionName: 'FX Expenses' },
];

export const DEFAULT_ROLE_TEMPLATES = [
  { name: 'Organization Owner', description: 'Full business access across settings, bank accounts, billing, reports, and team roles.' },
  { name: 'Counter Cashier', description: 'Customer billing, counter checkout, receipts, and warranty claims without cost or delete rights.' },
  { name: 'Store / Inventory Manager', description: 'Purchases, stock receiving, batches, warranty tracking, stock adjustments, and supplier claims.' },
  { name: 'Accountant', description: 'Bank accounts, journals, bank reconciliation, tax reports, and financial statements.' },
  { name: 'Viewer / Auditor', description: 'Read-only access across sales, purchases, reports, and activity history.' },
] as const;
