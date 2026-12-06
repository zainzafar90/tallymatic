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
    ['org_profile', 'Organization Profile', CRUD], ['branches', 'Branches & Counters', CRUD],
    ['fiscal_mode', 'FBR Fiscal Settings', ['view', 'modify']], ['tax_regions', 'Tax Regions', CRUD],
    ['tax_rates', 'Tax Rates (GST/ADT/FED/WHT)', CRUD], ['coa_nominals', 'Chart of Accounts', CRUD],
    ['currencies_fx', 'Currencies & Spot Rates', CRUD], ['fx_revaluation', 'FX Revaluation (FXR)', ['view', 'add', 'approve']],
    ['roles_rbac', 'Roles & Permissions', CRUD], ['user_policies', 'User Lock Dates & Guardrails', CRUD],
    ['approvals_config', 'Approval Workflows', CRUD], ['audit_log', 'Immutable Audit Trail', RPT],
    ['custom_fields', 'Custom Fields & Columns', CRUD], ['backups', 'Encrypted Backups', ['view', 'export']],
  ]],
  ['bank', [
    ['bank_accounts', 'Bank & Cash Nominals', CRUD], ['bank_transfers', 'Inter-Bank Transfers (TRI)', DOC],
    ['expense_vouchers', 'Expense Vouchers (EP)', DOC], ['other_receipts', 'Other Receipts (ER)', DOC],
    ['pdc_receivable', 'Customer PDCs (PDCR)', DOC], ['pdc_payable', 'Supplier PDCs (PDCP)', DOC],
    ['contra_payments', 'Contra Offset (CN)', DOC], ['bank_reconciliation', 'Bank Reconciliation', ['view', 'add', 'finish']],
    ['cheque_books', 'Cheque Books', CRUD], ['bank_reports', 'Banking Reports', RPT],
  ]],
  ['purchases', [
    ['suppliers', 'Suppliers Directory', CRUD], ['purchase_orders', 'Purchase Orders (PO)', DOC],
    ['grn', 'Goods Receipt Notes (GRN)', DOC], ['supplier_bills', 'Supplier Bills (VI)', DOC],
    ['po_overbilling', 'PO Overbilling Override', ['approve']], ['supplier_credits', 'Supplier Credits (VC)', DOC],
    ['supplier_payments', 'Supplier Payments (VP/VPW)', DOC], ['wht_remittances', 'FBR WHT Remittances', DOC],
    ['iris_annex_j', 'IRIS Annexure J', RPT], ['purchase_reports', 'Payables Reports', RPT],
  ]],
  ['sales', [
    ['customers', 'Customers Directory', CRUD], ['sales_quotations', 'Sales Quotations (SQ)', DOC],
    ['sales_orders', 'Sales Orders (SO)', DOC], ['gdn', 'Delivery Notes (GDN)', DOC],
    ['sales_invoices', 'Sales Invoices (SI)', DOC], ['pos_counter', 'Offline POS Counter', ['view', 'add', 'print', 'void']],
    ['sales_credits', 'Sales Credits (SC)', DOC], ['tranche_receipts', 'Tranche Receipts (SR)', DOC],
    ['customer_refunds', 'Customer Refunds (RSR/SCP)', DOC], ['public_khata', 'Live Khata Links', ['view', 'modify']],
    ['iris_annex_h1', 'IRIS Annexure H1', RPT], ['sales_reports', 'Receivables Reports', RPT],
  ]],
  ['inventory', [
    ['products', 'Catalog Products', CRUD], ['categories', 'Product Categories', CRUD],
    ['warehouses', 'Warehouse Locations', CRUD], ['uoms', 'Units of Measure', CRUD],
    ['product_uoms', 'Multi-UOM Pack Pricing', CRUD], ['opening_stock', 'Opening Stock (OS)', DOC],
    ['stock_adjust_in', 'Stock Adjustment In (ADI)', DOC], ['stock_adjust_out', 'Stock Adjustment Out (ADO)', DOC],
    ['stock_transfers', 'Warehouse Transfers', DOC], ['stock_lots', 'Dual-Clock Stock Lots', CRUD],
    ['barcode_labels', 'Barcode & QR Labels', ['view', 'print']], ['inventory_reports', 'Valuation Reports', RPT],
  ]],
  ['business_units', [
    ['divisions', 'Business Units / Divisions', CRUD], ['division_cashboxes', 'Division Cashboxes', CRUD],
    ['tranche_rules', 'Pro-Rata / Waterfall Rules', ['view', 'modify']], ['clearing_entries', 'Inter-Division Clearing', RPT],
    ['division_pnl', 'Division P&L & Cash', RPT], ['division_aging', 'Division AR Aging', RPT],
  ]],
  ['claims_rma', [
    ['warranty_policies', 'Shelf-Warranty Policies', CRUD], ['shelf_alerts', 'Expiry & Risk Alerts', ['view']],
    ['customer_claims', 'Customer Claims (CLM)', DOC], ['warranty_override', 'Expired Warranty Override', ['approve']],
    ['quarantine_stock', 'Quarantine Claim Stock', ['view', 'modify']], ['supplier_rma', 'Supplier RMA Settlement', DOC],
  ]],
  ['letter_of_credit', [
    ['lc_register', 'Letters of Credit', DOC], ['lc_margins', 'LC Margin Deposits', DOC], ['lc_reports', 'LC Statements', RPT],
  ]],
  ['landed_cost', [
    ['landed_cost_vouchers', 'Landed Cost Allocation', DOC], ['landed_cost_reports', 'Landed Cost Detail', RPT],
  ]],
  ['assembly', [
    ['boms', 'Bill of Materials', CRUD], ['assembly_jobs', 'Production Jobs (ASM)', DOC],
    ['assembly_costing', 'Manufacturing Costing', RPT], ['wastage_logs', 'Wastage & Scrap', CRUD],
  ]],
  ['fixed_assets', [
    ['asset_register', 'Fixed Asset Register', CRUD], ['depreciation_runs', 'Depreciation Journals (DEP)', DOC],
    ['asset_disposals', 'Asset Disposals', DOC], ['asset_reports', 'Fixed Asset Reports', RPT],
  ]],
  ['projects', [
    ['project_master', 'Projects Directory', CRUD], ['project_expenses', 'Project Allocations', CRUD],
    ['project_pnl', 'Project P&L & Cash Flow', RPT],
  ]],
  ['budget', [
    ['budget_plans', 'Fiscal Budgets', CRUD], ['budget_variance', 'Budget vs Actual', RPT],
  ]],
  ['workforce', [
    ['employees', 'Staff & Salespersons', CRUD], ['sales_targets', 'Sales Targets', CRUD],
    ['commissions', 'Commission Payouts', DOC], ['workforce_reports', 'Performance Reports', RPT],
  ]],
  ['tasks', [
    ['task_center', 'Task Center', CRUD], ['task_assign', 'Assign Team Tasks', ['modify']],
    ['recurring_templates', 'Recurring Vouchers', CRUD], ['missed_recurrence', 'Missed Recurrence Queue', ['view', 'add']],
  ]],
  ['vehicles', [
    ['fleet_master', 'Vehicles & Delivery Fleet', CRUD], ['trip_logs', 'Trip & Fuel Expenses', CRUD],
  ]],
  ['sms', [
    ['whatsapp_reminders', 'WhatsApp Khata Reminders', ['view', 'add']], ['sms_templates', 'SMS / Email Templates', CRUD],
  ]],
  ['shopify', [
    ['shopify_sync', 'Shopify Store Sync', CRUD], ['api_keys', 'Public REST API Keys', CRUD],
    ['manual_journals', 'Manual Journals (JN)', DOC], ['journal_reversals', 'Journal Reversals', ['add', 'approve']],
    ['trial_balance', 'Trial Balance & P&L', RPT], ['cash_accounting', 'Cash Basis Statements', RPT],
    ['analytical_reports', '63 Analytical Crosstabs', RPT], ['general_reports', 'All 413 Report Presets', RPT],
    ['excel_exports', 'Strict XLSX/CSV Exports', ['export']], ['pdf_letterheads', 'PDF Letterheads', CRUD],
    ['attachments', 'Bill Photos & PDFs', CRUD], ['data_migration', 'Octal Data Importer', ['import']],
    ['saas_billing', 'Plan & Add-on Entitlements', ['view', 'modify']], ['two_factor_auth', '2FA Enforcement', ['view', 'modify']],
    ['ip_allowlist', 'IP Allowlist Guard', ['view', 'modify']], ['portal_access', 'Customer Portal Access', ['view', 'modify']],
    ['stock_revaluation', 'Stock Valuation Audit', RPT], ['gl_daybook', 'Journal Day Book', RPT],
    ['combined_statements', 'Combined AR+AP Statements', RPT], ['period_closing', 'Fiscal Year Closing', ['approve']],
    ['credit_limit_override', 'Credit Limit Override', ['approve']], ['price_override', 'Fixed Sale Rate Override', ['approve']],
    ['cost_visibility', 'View Cost & Margin', ['view']], ['tax_return_export', 'Monthly Tax Return Pack', RPT],
  ]],
];

export const RBAC_PERMISSION_CATALOG: RbacPermissionScope[] = GROUP_RESOURCES.flatMap(([group, items]) =>
  items.map(([resourceKey, label, actions]) => ({ group, resourceKey, label, actions }))
);
