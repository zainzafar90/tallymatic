export const ACCOUNT_CATEGORIES = ['asset', 'liability', 'equity', 'income', 'expense'] as const;
export type AccountCategory = (typeof ACCOUNT_CATEGORIES)[number];

/** Complete Octal-verified + Tallymatic extended voucher types */
export const VOUCHER_TYPES = [
  'OS',   // Opening Stock
  'SQ',   // Sales Quotation (non-posting)
  'SO',   // Sales Order (non-posting)
  'GDN',  // Goods Delivery Note
  'SI',   // Sales Invoice (incl. POS)
  'SC',   // Sales Credit Note / Return
  'SR',   // Sales Receipt (Allocated or Advance)
  'RSR',  // Return of Unallocated Sales Receipt
  'SCP',  // Sales Credit Note Payment / Refund
  'RSCP', // Return of Sales Credit Note Payment
  'PO',   // Purchase Order (non-posting)
  'GRN',  // Goods Receipt Note
  'VI',   // Supplier Bill / Purchase Invoice
  'VC',   // Supplier Credit Note / Purchase Return
  'VP',   // Supplier Payment
  'VPW',  // Supplier Settlement Withholding Tax leg
  'VCR',  // Supplier Credit Note Receipt
  'RVP',  // Return of Supplier Payment
  'RVCR', // Return of Supplier Credit Receipt
  'EP',   // Other / Operating Expense Payment
  'ER',   // Other Receipt
  'TRI',  // Transfer In
  'TRO',  // Transfer Out
  'CN',   // Contra Payment (AR <-> AP clearing)
  'PDCR', // Customer Post-Dated Cheque (off-ledger until Cleared)
  'PDCP', // Supplier Post-Dated Cheque (off-ledger until Cleared)
  'ADI',  // Stock Adjustment In
  'ADO',  // Stock Adjustment Out
  'JN',   // Manual Journal Voucher
  'CLM',  // Customer / Supplier Warranty Claim & RMA
  'IUC',  // Inter-Unit Clearing Entry (Multi-Business-Unit)
  'LND',  // Landed Cost Allocation
  'LC',   // Letter of Credit
  'ASM',  // Manufacturing / Assembly Job
  'DEP',  // Fixed Asset Depreciation
  'FXR',  // Foreign Exchange Revaluation
] as const;
export type VoucherType = (typeof VOUCHER_TYPES)[number];

export const JOURNAL_STATUSES = ['draft', 'pending_approval', 'posted', 'reversed'] as const;
export type JournalStatus = (typeof JOURNAL_STATUSES)[number];

export const DOCUMENT_STATUSES = [
  'draft',
  'in_progress',
  'pending_approval',
  'approved',
  'partially_fulfilled',
  'fulfilled',
  'partially_paid',
  'paid',
  'rejected',
  'voided',
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const TRANCHE_ALLOCATION_MODES = ['pro_rata', 'priority_waterfall', 'manual'] as const;
export type TrancheAllocationMode = (typeof TRANCHE_ALLOCATION_MODES)[number];

export const LATE_CLAIM_SURPLUS_MODES = [
  'cross_offset_with_clearing',
  'unit_customer_credit',
  'cash_refund',
] as const;
export type LateClaimSurplusMode = (typeof LATE_CLAIM_SURPLUS_MODES)[number];

export const WARRANTY_CAP_POLICIES = [
  'none',
  'sale_relative',
  'capped_by_supplier',
  'lot_fixed',
] as const;
export type WarrantyCapPolicy = (typeof WARRANTY_CAP_POLICIES)[number];

export const REPLACEMENT_WARRANTY_POLICIES = [
  'inherit_remaining',
  'fresh_window',
  'capped_by_supplier',
] as const;
export type ReplacementWarrantyPolicy = (typeof REPLACEMENT_WARRANTY_POLICIES)[number];

export const CLAIM_RESOLUTIONS = [
  'direct_swap',
  'invoice_credit',
  'partial_allowance',
  'cash_refund',
  'supplier_replacement',
  'supplier_credit',
  'written_off',
] as const;
export type ClaimResolution = (typeof CLAIM_RESOLUTIONS)[number];

export const CLAIM_STATUSES = ['logged', 'inspected', 'approved', 'rejected', 'settled'] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const PDC_STATUSES = ['received', 'presented', 'cleared', 'returned', 'void', 'stopped'] as const;
export type PdcStatus = (typeof PDC_STATUSES)[number];

export const FISCAL_MODES = ['off', 'sandbox', 'live'] as const;
export type FiscalMode = (typeof FISCAL_MODES)[number];

export const ACCOUNTING_BASES = ['accrual', 'cash'] as const;
export type AccountingBasis = (typeof ACCOUNTING_BASES)[number];

export const COMMISSION_TAX_BASES = ['ex_tax', 'inc_tax'] as const;
export type CommissionTaxBasis = (typeof COMMISSION_TAX_BASES)[number];

export const WAREHOUSE_TYPES = ['standard', 'pos_counter', 'in_transit', 'quarantine_claim'] as const;
export type WarehouseType = (typeof WAREHOUSE_TYPES)[number];

export const LOCK_DATE_MODES = ['none', 'fixed_date', 'rolling_days'] as const;
export type LockDateMode = (typeof LOCK_DATE_MODES)[number];

export const PAYMENT_MODES = [
  'cash',
  'bank_transfer',
  'cheque',
  'pdc',
  'card',
  'online_wallet',
  'contra',
] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

/** 16 RBAC form groups matching live Octal Accounts 01-role-permissions.md */
export const RBAC_PERMISSION_GROUPS = [
  'settings',
  'bank',
  'purchases',
  'sales',
  'inventory',
  'letter_of_credit',
  'vehicles',
  'projects',
  'assembly',
  'landed_cost',
  'budget',
  'sms',
  'fixed_assets',
  'tasks',
  'workforce',
  'shopify',
  'business_units',
  'claims_rma',
] as const;
export type RbacPermissionGroup = (typeof RBAC_PERMISSION_GROUPS)[number];

export const RBAC_ACTIONS = [
  'view',
  'add',
  'modify',
  'delete',
  'print',
  'import',
  'export',
  'approve',
  'finish',
  'void',
] as const;
export type RbacAction = (typeof RBAC_ACTIONS)[number];
