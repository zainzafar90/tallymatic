import type { RbacAction, RbacPermissionGroup } from './enums.js';

export interface RbacPermissionScope {
  group: RbacPermissionGroup;
  resourceKey: string;
  label: string;
  actions: RbacAction[];
}

const CRUD: RbacAction[] = ['view', 'add', 'modify', 'delete'];
const DOC: RbacAction[] = ['view', 'add', 'modify', 'delete', 'print', 'approve', 'void'];
const RPT: RbacAction[] = ['view', 'export', 'print'];

const GROUP_RESOURCES: ReadonlyArray<readonly [RbacPermissionGroup, ReadonlyArray<readonly [string, string, RbacAction[]]>]> = [
  ['settings', [
    ['org_profile', 'Company Profile', CRUD], ['branches', 'Branches & Counters', CRUD],
    ['fiscal_mode', 'FBR Digital Invoicing Mode', ['view', 'modify']], ['tax_regions', 'Tax Regions', CRUD],
    ['tax_rates', 'Sales & Withholding Tax Rates', CRUD], ['coa_nominals', 'Chart of Accounts', CRUD],
    ['currencies_fx', 'Currencies & Exchange Rates', CRUD], ['fx_revaluation', 'Currency Revaluation', ['view', 'add', 'approve']],
    ['roles_rbac', 'Roles & Permissions', CRUD], ['user_policies', 'User Lock Dates & Controls', CRUD],
    ['approvals_config', 'Approval Requests', CRUD], ['audit_log', 'Activity History', RPT],
    ['custom_fields', 'Custom Fields & Columns', CRUD], ['backups', 'Data Backups', ['view', 'export']],
  ]],
  ['bank', [
    ['bank_accounts', 'Bank & Cash Accounts', CRUD], ['bank_transfers', 'Bank Transfers', DOC],
    ['expense_vouchers', 'Business Expenses', DOC], ['other_receipts', 'Other Receipts', DOC],
    ['pdc_receivable', 'Customer Post-Dated Cheques', DOC], ['pdc_payable', 'Supplier Post-Dated Cheques', DOC],
    ['contra_payments', 'Customer–Supplier Offset', DOC], ['bank_reconciliation', 'Bank Reconciliation', ['view', 'add', 'finish']],
    ['cheque_books', 'Cheque Books', CRUD], ['bank_reports', 'Banking Reports', RPT],
  ]],
  ['purchases', [
    ['suppliers', 'Suppliers Directory', CRUD], ['purchase_orders', 'Purchase Orders', DOC],
    ['grn', 'Goods Received Notes', DOC], ['supplier_bills', 'Supplier Bills', DOC],
    ['po_overbilling', 'Allow Over-Billing on Purchase Orders', ['approve']], ['supplier_credits', 'Purchase Returns', DOC],
    ['supplier_payments', 'Supplier Payments', DOC], ['wht_remittances', 'FBR Withholding Tax Deposits', DOC],
    ['iris_annex_j', 'FBR Purchases Return (Annex J)', RPT], ['purchase_reports', 'Supplier & Payables Reports', RPT],
  ]],
  ['sales', [
    ['customers', 'Customers Directory', CRUD], ['sales_quotations', 'Sales Quotations', DOC],
    ['sales_orders', 'Sales Orders', DOC], ['gdn', 'Delivery Challans', DOC],
    ['sales_invoices', 'Sales Invoices', DOC], ['pos_counter', 'POS Counter', ['view', 'add', 'print', 'void']],
    ['sales_credits', 'Sales Returns & Credit Notes', DOC], ['tranche_receipts', 'Customer Receipts', DOC],
    ['customer_refunds', 'Customer Refunds', DOC], ['public_khata', 'Live Customer Statement Links', ['view', 'modify']],
    ['iris_annex_h1', 'FBR Sales Return (Annex H1)', RPT], ['sales_reports', 'Sales & Receivables Reports', RPT],
  ]],
  ['inventory', [
    ['products', 'Products Catalog', CRUD], ['categories', 'Product Categories', CRUD],
    ['warehouses', 'Warehouses & Godowns', CRUD], ['uoms', 'Units of Measure', CRUD],
    ['product_uoms', 'Product Pack & Box Sizes', CRUD], ['opening_stock', 'Opening Stock', DOC],
    ['stock_adjust_in', 'Stock Additions', DOC], ['stock_adjust_out', 'Stock Removals & Write-Offs', DOC],
    ['stock_transfers', 'Warehouse Transfers', DOC], ['stock_lots', 'Stock Batches & Expiry', CRUD],
    ['barcode_labels', 'Barcode & Shelf Labels', ['view', 'print']], ['inventory_reports', 'Inventory & Valuation Reports', RPT],
  ]],
  ['business_units', [
    ['divisions', 'Business Divisions', CRUD], ['division_cashboxes', 'Division Cashboxes', CRUD],
    ['tranche_rules', 'Payment Split Rules', ['view', 'modify']], ['clearing_entries', 'Division Adjustments', RPT],
    ['division_pnl', 'Division Profit & Cash', RPT], ['division_aging', 'Division Receivables Aging', RPT],
  ]],
  ['claims_rma', [
    ['warranty_policies', 'Stock Warranty Policies', CRUD], ['shelf_alerts', 'Warranty Expiry Alerts', ['view']],
    ['customer_claims', 'Customer Warranty Claims', DOC], ['warranty_override', 'Expired Warranty Override', ['approve']],
    ['quarantine_stock', 'Defective Claim Stock', ['view', 'modify']], ['supplier_rma', 'Supplier Claim Recovery', DOC],
  ]],
  ['letter_of_credit', [
    ['lc_register', 'Import Letters of Credit', DOC], ['lc_margins', 'L/C Margin Deposits', DOC], ['lc_reports', 'L/C Statements', RPT],
  ]],
  ['landed_cost', [
    ['landed_cost_vouchers', 'Import Freight & Customs', DOC], ['landed_cost_reports', 'Import Cost Breakdown', RPT],
  ]],
  ['assembly', [
    ['boms', 'Product Recipes (BOM)', CRUD], ['assembly_jobs', 'Production Runs', DOC],
    ['assembly_costing', 'Production Costing', RPT], ['wastage_logs', 'Wastage & Scrap', CRUD],
  ]],
  ['fixed_assets', [
    ['asset_register', 'Fixed Assets Register', CRUD], ['depreciation_runs', 'Monthly Depreciation', DOC],
    ['asset_disposals', 'Asset Sales & Disposals', DOC], ['asset_reports', 'Fixed Asset Reports', RPT],
  ]],
  ['projects', [
    ['project_master', 'Projects Directory', CRUD], ['project_expenses', 'Project Expenses', CRUD],
    ['project_pnl', 'Project Profit & Cash Flow', RPT],
  ]],
  ['budget', [
    ['budget_plans', 'Annual Budgets', CRUD], ['budget_variance', 'Budget vs Actual', RPT],
  ]],
  ['workforce', [
    ['employees', 'Staff & Salespersons', CRUD], ['sales_targets', 'Sales Targets', CRUD],
    ['commissions', 'Commission Payouts', DOC], ['workforce_reports', 'Sales Team Reports', RPT],
  ]],
  ['tasks', [
    ['task_center', 'Task Center', CRUD], ['task_assign', 'Assign Team Tasks', ['modify']],
    ['recurring_templates', 'Scheduled Recurring Bills', CRUD], ['missed_recurrence', 'Pending Scheduled Bills', ['view', 'add']],
  ]],
  ['vehicles', [
    ['fleet_master', 'Vehicles & Delivery Fleet', CRUD], ['trip_logs', 'Trip & Fuel Expenses', CRUD],
  ]],
  ['sms', [
    ['whatsapp_reminders', 'WhatsApp Balance Reminders', ['view', 'add']], ['sms_templates', 'Message Templates', CRUD],
  ]],
  ['shopify', [
    ['shopify_sync', 'Shopify Store Sync', CRUD], ['api_keys', 'API Keys', CRUD],
    ['manual_journals', 'Manual Journal Entries', DOC], ['journal_reversals', 'Journal Reversals', ['add', 'approve']],
    ['trial_balance', 'Trial Balance & Profit & Loss', RPT], ['cash_accounting', 'Cash Basis Statements', RPT],
    ['analytical_reports', '12-Month Trend Reports', RPT], ['general_reports', 'All Business Reports', RPT],
    ['excel_exports', 'Excel & CSV Exports', ['export']], ['pdf_letterheads', 'PDF Letterheads', CRUD],
    ['attachments', 'Bill Photos & PDFs', CRUD], ['data_migration', 'CSV Data Importer', ['import']],
    ['saas_billing', 'Workspace Plan & Add-ons', ['view', 'modify']], ['two_factor_auth', 'Two-Factor Login', ['view', 'modify']],
    ['ip_allowlist', 'IP Access Restriction', ['view', 'modify']], ['portal_access', 'Customer Portal Access', ['view', 'modify']],
    ['stock_revaluation', 'Stock Valuation Reports', RPT], ['gl_daybook', 'Journal Day Book', RPT],
    ['combined_statements', 'Combined Party Statements', RPT], ['period_closing', 'Financial Year Closing', ['approve']],
    ['credit_limit_override', 'Credit Limit Override', ['approve']], ['price_override', 'Manual Sale Price Override', ['approve']],
    ['cost_visibility', 'View Cost & Profit Margins', ['view']], ['tax_return_export', 'Monthly Tax Return Pack', RPT],
  ]],
];

export const RBAC_PERMISSION_CATALOG: RbacPermissionScope[] = GROUP_RESOURCES.flatMap(([group, items]) =>
  items.map(([resourceKey, label, actions]) => ({ group, resourceKey, label, actions }))
);
