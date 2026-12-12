import { ANALYTICAL_PRESETS, analyticalPreset } from './analytical-presets.js';
import { PDC_STATUSES } from './enums.js';

export type ReportCategory =
  | 'management'
  | 'sales'
  | 'purchases'
  | 'cash_bank'
  | 'inventory'
  | 'taxation'
  | 'projects'
  | 'manufacturing'
  | 'fixed_assets'
  | 'analytical'
  | 'business_units'
  | 'governance';

export type ReportPlanTier = 'starter' | 'prime' | 'advanced_plus' | 'executive' | 'addon_analytical';

export interface ReportPresetDefinition {
  label: string;
  variant: string;
}

export interface ReportEngineDefinition {
  id: string;
  name: string;
  category: ReportCategory;
  presetCount: number;
  planRequired: ReportPlanTier;
  supportsCashBasis?: boolean;
  partyScope?: 'customer' | 'supplier' | 'both';
  description: string;
  presets: ReportPresetDefinition[];
  samplePresets: string[];
}

function def(
  spec: Omit<ReportEngineDefinition, 'presetCount' | 'samplePresets'>
): ReportEngineDefinition {
  return {
    ...spec,
    presetCount: spec.presets.length,
    samplePresets: spec.presets.map((p) => p.label),
  };
}

/* Honest catalog: every preset maps to a live SQL execution variant */
export const REPORT_ENGINES: ReportEngineDefinition[] = [
  def({
    id: 'financial_statements',
    name: 'Financial Statements (P&L, Balance Sheet, Trial Balance)',
    category: 'management',
    planRequired: 'starter',
    supportsCashBasis: true,
    description: 'Accrual and Cash-Basis Trial Balance, Profit & Loss Account, and Balance Sheet.',
    presets: [
      { label: 'Trial Balance', variant: 'trial_balance' },
      { label: 'Profit & Loss Account', variant: 'profit_and_loss' },
      { label: 'Balance Sheet', variant: 'balance_sheet' },
      { label: 'Profit & Loss Account Summary', variant: 'profit_and_loss_summary' },
      { label: 'Profit & Loss Account Detailed', variant: 'profit_and_loss_detailed' },
      { label: 'Income Statement', variant: 'income_statement' },
      { label: 'Periodic Balance Sheet', variant: 'periodic_balance_sheet' },
      { label: 'Periodic Trial Balance', variant: 'periodic_trial_balance' },
      { label: 'Nominal Accounts List', variant: 'nominal_directory' },
      { label: 'Trial Balance (6 Columns)', variant: 'trial_balance_six_columns' },
      { label: 'Expenses Nominal Summary', variant: 'expense_nominal_summary' },
      { label: 'Profit & Loss Account Comparative Details', variant: 'profit_and_loss_comparative' },
    ],
  }),
  def({
    id: 'ledger_activity',
    name: 'General Ledger & Journal Day Book',
    category: 'management',
    planRequired: 'starter',
    supportsCashBasis: true,
    description: 'Nominal Activities with running debits/credits and Journal Day Book.',
    presets: [
      { label: 'Nominal Activities', variant: 'nominal_activities' },
      { label: 'Journal Day Book', variant: 'journal_day_book' },
    ],
  }),
  def({
    id: 'business_unit_settlement',
    name: 'Business Units — Tranche Cash, AR & Partner Settlement',
    category: 'business_units',
    planRequired: 'starter',
    description: 'Per-division P&L, cash collected, open AR tranches, and inter-division clearing.',
    presets: [
      { label: 'Division Cashbox & Tranche Settlement', variant: 'division_settlement' },
      { label: 'Inter-Division Clearing Ledger', variant: 'division_clearing' },
    ],
  }),
  def({
    id: 'warranty_claims_rma',
    name: 'Shelf-Warranty Alerts, Claims & Supplier RMA',
    category: 'inventory',
    planRequired: 'starter',
    description: 'Dual-clock supplier shelf-warranty countdowns, FEFO expiry alerts, customer claims, and quarantine RMA stock.',
    presets: [
      { label: 'Expiring Supplier Shelf-Warranty Stock', variant: 'shelf_warranty' },
      { label: 'Physical Shelf-Life FEFO Alerts', variant: 'fefo_expiry' },
      { label: 'Customer Warranty Claims Register', variant: 'claims_register' },
      { label: 'Open Supplier RMA Recovery', variant: 'open_rma' },
      { label: 'Quarantine Claim Stock Valuation', variant: 'quarantine_stock' },
    ],
  }),
  def({
    id: 'sales_register',
    partyScope: 'customer',
    name: 'Sales & Credit Notes Register',
    category: 'sales',
    planRequired: 'starter',
    description: 'Posted Sales Invoices (SI) and Sales Credit Notes (SC) with tax and balance tracking.',
    presets: [
      { label: 'Sale Invoices/Credits (By Date)', variant: 'sales_by_date' },
      { label: 'Sale Summary (By Customers)', variant: 'sales_by_customer' },
      { label: 'Sale Invoices/Credits Detail (By Date)', variant: 'sales_detail' },
      { label: 'Sale Summary (By Date)', variant: 'sales_daily' },
      { label: 'Sale Invoices/Credits Detail (By Customer/Product)', variant: 'sales_party_lines' },
      { label: 'Customer Products Sale Summary', variant: 'sales_customer_products' },
      { label: 'Product Sale Summary', variant: 'sales_products' },
      { label: 'Category Sale Summary', variant: 'sales_categories' },
      { label: 'Product Sale Summary (By Batch)', variant: 'sales_batches' },
      { label: 'Customer Products', variant: 'sales_customer_history' },
      { label: 'Sale Invoices/Credits Detail (By Invoice)', variant: 'sales_invoice_lines' },
      { label: 'Unpaid Sale Invoices/Credits (By Date)', variant: 'sales_unpaid' },
      { label: 'Part Paid Sale Invoices/Credits (By Date)', variant: 'sales_partial' },
      { label: 'Sale Invoices/Credits with Recovery Detail (By Date)', variant: 'sales_recovery_date' },
      { label: 'Sale Invoices/Credits with Recovery Detail (By Customer)', variant: 'sales_recovery_customer' },
      { label: 'Customer Opening Balance', variant: 'sales_opening' },
      { label: 'Customer Performance', variant: 'sales_customer_performance' },
      { label: 'Product Performance', variant: 'sales_product_performance' },
      { label: 'Customer Field Activity Summary', variant: 'sales_customer_field' },
      { label: 'Sale Summary by Product Field', variant: 'sales_product_field' },
      { label: 'Customers by Last Sale', variant: 'sales_customer_recency' },
      { label: 'Products by Last Sale', variant: 'sales_product_recency' },
    ],
  }),
  def({
    id: 'receivables_aging',
    partyScope: 'customer',
    name: 'Receivables, Recovery & Aged Debtors',
    category: 'sales',
    planRequired: 'starter',
    description: 'Historical point-in-time Aged Debtors Summary and open customer receivable buckets.',
    presets: [
      { label: 'Aged Debtors Summary', variant: 'aged_debtors' },
      { label: 'Sale Recovery (By Date)', variant: 'receipts_register' },
      { label: 'Sale Recovery with Invoice Detail (By Date)', variant: 'receipts_allocations' },
      { label: 'Un Allocated Sales Recovery (By Date)', variant: 'receipts_unallocated' },
      { label: 'Aged Debtors Detail (By Date)', variant: 'aged_debtors_detail' },
      { label: 'Sale Recovery Summary (By Date)', variant: 'receipts_daily' },
      { label: 'Sale Recovery Summary (By Customers)', variant: 'receipts_by_customer' },
      { label: 'Sale Recovery (By Creation Date)', variant: 'receipts_by_creation' },
      { label: 'Sale Recovery with Invoice Data (Receipt Date)', variant: 'receipts_invoice_recovery' },
      { label: 'Sale Recovery with Invoice Data (Invoice Date)', variant: 'receipts_invoice_recovery_by_invoice_date' },
      { label: 'Sales and Recovery Data with Comparative', variant: 'recovery_comparative' },
    ],
  }),
  def({
    id: 'party_statements',
    partyScope: 'both',
    name: 'Customer, Supplier & Combined Statements',
    category: 'sales',
    planRequired: 'starter',
    description: 'GL-reconciled Customer, Supplier, and Combined Contra party balance summaries.',
    presets: [
      { label: 'Customer Balances Statement', variant: 'customer_summary' },
      { label: 'Supplier Balances Statement', variant: 'supplier_summary' },
      { label: 'Combined Account Balances Summary', variant: 'combined_summary' },
      { label: 'Customer Statement', variant: 'customer_statement' },
      { label: 'Customer Statement (Invoice Detail)', variant: 'customer_statement_detail' },
      { label: 'Customer Statement Outstanding Items', variant: 'customer_outstanding' },
      { label: 'Customer List', variant: 'customer_directory' },
      { label: 'Supplier Statement', variant: 'supplier_statement' },
      { label: 'Supplier List', variant: 'supplier_directory' },
      { label: 'Supplier Statement (Invoice Detail)', variant: 'supplier_statement_detail' },
      { label: 'Customers Activity Summary', variant: 'customer_activity' },
      { label: 'Supplier Activity Summary', variant: 'supplier_activity' },
      { label: 'Combined Account Activity Summary', variant: 'combined_activity' },
      { label: 'Combined Account Statement', variant: 'combined_statement' },
      { label: 'Combined Account Statement (Invoice Detail)', variant: 'combined_statement_detail' },
      { label: 'Sale Invoices Statement Detail', variant: 'customer_invoice_statement_detail' },
    ],
  }),
  def({
    id: 'order_pipeline',
    partyScope: 'both',
    name: 'Quotations, Sales Orders & Purchase Orders',
    category: 'sales',
    planRequired: 'starter',
    description: '3-way Ordered, Dispatched/Received, and Invoiced/Billed status across SQ, SO, and PO.',
    presets: [
      { label: 'Sale Orders Detail Pending', variant: 'so_pending' },
      { label: 'Purchase Orders Detail Pending', variant: 'po_pending' },
      { label: 'Sale Quotations By Date', variant: 'sq_by_date' },
      { label: 'Sale Quotations By Status', variant: 'sq_by_status' },
      { label: 'Sale Quotations Detail By Date', variant: 'sq_detail' },
      { label: 'Sale Quotations Summary By Products', variant: 'sq_products' },
      { label: 'Sale Quotations Detail Closed', variant: 'sq_closed' },
      { label: 'Sale Quotations Detail Pending', variant: 'sq_pending' },
      { label: 'Aged Sale Quotations Detail (Currently Open)', variant: 'sq_aged_pending' },
      { label: 'Sale Quotations Summary By Customer', variant: 'sq_by_customer' },
      { label: 'Rejected Sale Quotations', variant: 'sq_rejected' },
      { label: 'Rejected Sale Quotations Detail', variant: 'sq_rejected_detail' },
      { label: 'Rejected Sale Orders', variant: 'so_rejected' },
      { label: 'Rejected Sale Orders Detail', variant: 'so_rejected_detail' },
      { label: 'Rejected Purchase Orders', variant: 'po_rejected' },
      { label: 'Rejected Purchase Orders Detail', variant: 'po_rejected_detail' },
      { label: 'Sale Orders By Date', variant: 'so_by_date' },
      { label: 'Sale Orders By Status', variant: 'so_by_status' },
      { label: 'Sale Orders Detail By Date', variant: 'so_detail' },
      { label: 'Aged Sale Orders Detail (Currently Open)', variant: 'so_aged_pending' },
      { label: 'Sale Orders Summary By Products', variant: 'so_products' },
      { label: 'Sale Orders Detail Closed', variant: 'so_closed' },
      { label: 'Sale Orders Detail OverBilled', variant: 'so_overbilled' },
      { label: 'Sale Orders Summary By Customer', variant: 'so_by_customer' },
      { label: 'Purchase Orders By Date', variant: 'po_by_date' },
      { label: 'Purchase Orders By Status', variant: 'po_by_status' },
      { label: 'Purchase Orders Detail By Date', variant: 'po_detail' },
      { label: 'Purchase Orders Summary By Products', variant: 'po_products' },
      { label: 'Purchase Orders Detail Closed', variant: 'po_closed' },
      { label: 'Purchase Orders Detail OverBilled', variant: 'po_overbilled' },
      { label: 'Purchase Orders Summary By Supplier', variant: 'po_by_supplier' },
    ],
  }),
  def({
    id: 'fulfillment_notes',
    name: 'GDN & GRN Fulfillment Registers',
    category: 'inventory',
    planRequired: 'starter',
    description: 'Goods Dispatch Notes (GDN) and Goods Receipt Notes (GRN) fulfillment tracking.',
    partyScope: 'both',
    presets: [
      { label: 'Goods Dispatch Note (By Date)', variant: 'gdn_register' },
      { label: 'Goods Receipt Note (By Supplier)', variant: 'grn_register' },
      { label: 'Goods Dispatch Note Detail (By Date)', variant: 'gdn_detail' },
      { label: 'Goods Dispatch Note Product Summary', variant: 'gdn_products' },
      { label: 'Goods Dispatch Note Product Summary (By Customer)', variant: 'gdn_party_products' },
      { label: 'Goods Dispatch Note Product Summary (By Location)', variant: 'gdn_location_products' },
      { label: 'Pending Invoice GDN (By Date)', variant: 'gdn_pending' },
      { label: 'Pending Invoice GDN Detail (By Date)', variant: 'gdn_pending_detail' },
      { label: 'Pending Invoice GDN Product Summary', variant: 'gdn_pending_products' },
      { label: 'Pending Invoice GDN Summary (By Customer)', variant: 'gdn_pending_party' },
      { label: 'Pending Invoice GDN Product Summary (By Location)', variant: 'gdn_pending_location' },
      { label: 'Goods Receipt Note (By Date)', variant: 'grn_by_date' },
      { label: 'Goods Receipt Note Detail (By Date)', variant: 'grn_detail' },
      { label: 'Goods Receipt Note Product Summary', variant: 'grn_products' },
      { label: 'Goods Receipt Note Product Summary (By Supplier)', variant: 'grn_party_products' },
      { label: 'Goods Receipt Note Product Summary (By Location)', variant: 'grn_location_products' },
      { label: 'Pending Bill GRN (By Date)', variant: 'grn_pending' },
      { label: 'Pending Bill GRN Detail (By Date)', variant: 'grn_pending_detail' },
      { label: 'Pending Bill GRN Product Summary', variant: 'grn_pending_products' },
      { label: 'Pending Bill GRN Summary (By Supplier)', variant: 'grn_pending_party' },
      { label: 'Pending Bill GRN Product Summary (By Location)', variant: 'grn_pending_location' },
    ],
  }),
  def({
    id: 'purchase_payables',
    partyScope: 'supplier',
    name: 'Purchases, Payables & Aged Creditors',
    category: 'purchases',
    planRequired: 'starter',
    description: 'Historical point-in-time Aged Creditors Summary and supplier payable buckets.',
    presets: [
      { label: 'Aged Creditors Summary', variant: 'aged_creditors' },
      { label: 'Purchase Bills/Credits (By Supplier)', variant: 'bills_by_supplier' },
      { label: 'FX Bills & Credits Detail', variant: 'fx_bills_detail' },
      { label: 'Purchase Bills/Credits (By Date)', variant: 'bills_by_date' },
      { label: 'Purchase Summary (By Date)', variant: 'bills_daily' },
      { label: 'Purchase Summary (By Suppliers)', variant: 'bills_summary' },
      { label: 'Bill Payment with Bill Detail (By Date)', variant: 'payments_allocations' },
      { label: 'Unpaid Supplier Bills/Credits (By Date)', variant: 'bills_unpaid' },
      { label: 'Part Paid Supplier Bills/Credits (By Date)', variant: 'bills_partial' },
      { label: 'Purchase Bills/Credits Detail (By Date)', variant: 'bills_detail' },
      { label: 'Purchase Bills/Credits Detail (By Supplier)', variant: 'bills_detail_supplier' },
      { label: 'Purchase Bills/Credits with Payment Detail (By Date)', variant: 'bills_payment_date' },
      { label: 'Purchase Bills/Credits with Payment Detail (By Supplier)', variant: 'bills_payment_supplier' },
      { label: 'Supplier Opening Balance', variant: 'bills_opening' },
      { label: 'Product Purchase Detail (By Date)', variant: 'bills_products_date' },
      { label: 'Product Purchase Detail (By Product)', variant: 'bills_products_detail' },
      { label: 'Product Purchase Summary', variant: 'bills_products_summary' },
      { label: 'Supplier Payments (By Date)', variant: 'payments_register' },
      { label: 'Unallocated Supplier Payments (By Date)', variant: 'payments_unallocated' },
      { label: 'Aged Creditors Detail (By Date)', variant: 'aged_creditors_detail' },
    ],
  }),
  def({
    id: 'cash_bank_reconciliation',
    name: 'Cash, Bank & Reconciliation Suite',
    category: 'cash_bank',
    planRequired: 'starter',
    description: 'Live Cashbox & Bank account balances, statement reconciliation, and Post-Dated Cheques.',
    partyScope: 'both',
    presets: [
      { label: 'Bank Balances', variant: 'bank_balances' },
      { label: 'Post-Dated Cheques', variant: 'pdc_register' },
      { label: 'Customer Post-Dated Cheques', variant: 'pdc_customer' },
      { label: 'Supplier Post-Dated Cheques', variant: 'pdc_supplier' },
      { label: 'Bank Sales Receipts', variant: 'bank_sales_receipts' },
      { label: 'Supplier Payments', variant: 'bank_supplier_payments' },
      { label: 'Bank Receipts', variant: 'bank_receipts' },
      { label: 'Bank Payments', variant: 'bank_payments' },
      { label: 'Bank Transfers', variant: 'bank_transfers' },
      { label: 'Bank Activity Summary', variant: 'bank_activity_summary' },
      { label: 'Grouped Bank Activity', variant: 'bank_grouped' },
      { label: 'Bank Activity', variant: 'bank_activity' },
      { label: 'Bank Reconciled Items', variant: 'bank_reconciled' },
      { label: 'Bank Un-Reconciled Items', variant: 'bank_unreconciled' },
      { label: 'Bank Reconciliation', variant: 'bank_reconciliation' },
      { label: 'Bank Activity Summary (By Type)', variant: 'bank_by_type' },
    ],
  }),
  def({
    id: 'inventory_valuation',
    name: 'Inventory Stock, Valuation & Price Lists',
    category: 'inventory',
    planRequired: 'starter',
    description: 'Historical FIFO + Landed Stock Valuation, Batch Stock, Low Stock, Out of Stock, and Wholesale Price Lists.',
    presets: [
      { label: 'Stock Valuation (By Location)', variant: 'stock_valuation' },
      { label: 'Product Stock (By Location / Batch)', variant: 'stock_by_batch' },
      { label: 'Products List', variant: 'products_list' },
      { label: 'Opening Stock', variant: 'opening_stock' },
      { label: 'Finished Products Stock Statement', variant: 'finished_stock' },
      { label: 'Stock Movement', variant: 'stock_movement' },
      { label: 'Advanced Stock Quantity', variant: 'advanced_stock' },
      { label: 'Multi-Unit Price List', variant: 'multi_unit_price' },
      { label: 'Stock Transfer Detail', variant: 'transfer_detail' },
      { label: 'Stock Transfer Summary', variant: 'transfer_summary' },
      { label: 'Quantity Summary By Transaction', variant: 'qty_transaction' },
      { label: 'Product Stock Sales Purchases Summary', variant: 'stock_sales_purchases' },
      { label: 'Inventory Transactions Summary By Product', variant: 'stock_product_totals' },
      { label: 'Stock Adjustment Detail (By Date)', variant: 'adjustment_detail' },
      { label: 'Product Rates', variant: 'product_rates' },
      { label: 'Low Stock', variant: 'low_stock' },
      { label: 'Out of Stock', variant: 'out_of_stock' },
      { label: 'Price List', variant: 'price_list' },
    ],
  }),
  def({
    id: 'serial_trace',
    name: 'Serial & Lot Traceability',
    category: 'inventory',
    planRequired: 'executive',
    description: 'Forward and backward stock lot and serial traceability across warehouses.',
    presets: [
      { label: 'Serial & Lot Trace', variant: 'serial_trace' },
      { label: 'Serial Stock', variant: 'serial_stock' },
      { label: 'Serial Sales', variant: 'serial_sales' },
      { label: 'Serial Reconciliation', variant: 'serial_reconciliation' },
      { label: 'Product Activity', variant: 'product_activity' },
      { label: 'Stock Quantity', variant: 'stock_quantity' },
    ],
  }),
  def({
    id: 'landed_cost_lc',
    name: 'Landed Cost & Letter of Credit',
    category: 'purchases',
    planRequired: 'advanced_plus',
    description: 'Customs/freight landed cost capitalizations and import Letters of Credit.',
    presets: [
      { label: 'Landed Cost Detail', variant: 'landed_cost' },
      { label: 'Letter of Credit Statement', variant: 'lc_statement' },
    ],
  }),
  def({
    id: 'tax_compliance',
    name: 'GST, ADT & FED Tax Compliance + IRIS Annexures',
    category: 'taxation',
    planRequired: 'starter',
    description: 'GST on Sales Invoices and Supplier Bills, ADT and FED control movements, tax rates and the IRIS H1 stock statement.',
    presets: [
      { label: 'GST Return Summary', variant: 'gst_summary' },
      { label: 'GST Sales Invoices and Credits', variant: 'gst_sales_detail' },
      { label: 'GST Supplier Bills and Credits', variant: 'gst_bills_detail' },
      { label: 'GST Document Detail', variant: 'gst_detail' },
      { label: 'GST Annual Overview by Month', variant: 'gst_annual' },
      { label: 'Output GST by Posted Rate', variant: 'gst_sales_rate' },
      { label: 'GST Sales by Date', variant: 'gst_sales_daily' },
      { label: 'GST Purchases by Date', variant: 'gst_bills_daily' },
      { label: 'GST Sales by Customer', variant: 'gst_sales_customer' },
      { label: 'GST Purchases by Supplier', variant: 'gst_bills_supplier' },
      { label: 'GST Rates List', variant: 'gst_rates' },
      { label: 'GST Sales Lines by Posted Rate', variant: 'gst_sales_lines' },
      { label: 'ADT Control Movements by Month', variant: 'adt_annual' },
      { label: 'ADT Control Activity by Voucher', variant: 'adt_control_detail' },
      { label: 'ADT Control Summary by Linked Rate Code', variant: 'adt_control_rate' },
      { label: 'ADT Rates List', variant: 'adt_rates' },
      { label: 'FED Control Movements by Month', variant: 'fed_annual' },
      { label: 'FED Control Activity by Voucher', variant: 'fed_control_detail' },
      { label: 'FED Control Summary by Linked Rate Code', variant: 'fed_control_rate' },
      { label: 'FED Rates List', variant: 'fed_rates' },
      { label: 'Annexure H1 — All Products Stock Statement (IRIS)', variant: 'iris_h1' },
      { label: 'Supplier Purchases & Input Tax', variant: 'iris_j' },
    ],
  }),
  def({
    id: 'wht_compliance',
    name: 'Customer & Supplier Withholding Tax (WHT)',
    category: 'taxation',
    planRequired: 'starter',
    description: 'Withholding tax deductions on settlements and FBR WHT payment logs.',
    presets: [
      { label: 'WHT Deduction and Payment Summary', variant: 'wht_summary' },
      { label: 'Sales Invoices with WHT by Date', variant: 'wht_sales_deductions_date' },
      { label: 'Sales Invoices with WHT by Customer', variant: 'wht_sales_deductions_customer' },
      { label: 'Customer WHT by Date', variant: 'wht_advance_daily' },
      { label: 'Customer WHT by Customer', variant: 'wht_advance_customer' },
      { label: 'Customer WHT by Month', variant: 'wht_advance_monthly' },
      { label: 'Customer WHT Vouchers Without Recorded Rates', variant: 'wht_advance_unrated' },
      { label: 'Sales Invoices and Credits with Allocated WHT by Date', variant: 'wht_sales_date' },
      { label: 'Sales Invoices and Credits with Allocated WHT by Customer', variant: 'wht_sales_customer' },
      { label: 'Supplier Bills with WHT by Date', variant: 'wht_bills_deductions_date' },
      { label: 'Supplier Bills with WHT by Supplier', variant: 'wht_bills_deductions_supplier' },
      { label: 'WHT Deductions by Date', variant: 'wht_deductions_daily' },
      { label: 'WHT Deductions by Supplier', variant: 'wht_deductions_supplier' },
      { label: 'FBR WHT Payments by Date', variant: 'wht_remittances' },
      { label: 'FBR WHT Payment Summary by Date', variant: 'wht_remittances_daily' },
      { label: 'WHT Deductions and FBR Payments by Month', variant: 'wht_monthly' },
      { label: 'Supplier WHT Deductions and Unassigned FBR Payments', variant: 'wht_deductions_supplier_control' },
      { label: 'WHT Deductions by Rate Code', variant: 'wht_deductions_rate' },
      { label: 'WHT Rates List', variant: 'wht_rates' },
      { label: 'Supplier Bills and Credits with Allocated WHT by Date', variant: 'wht_bills_date' },
      { label: 'Supplier Bills and Credits with Allocated WHT by Supplier', variant: 'wht_bills_supplier' },
    ],
  }),
  def({
    id: 'workforce_commissions',
    name: 'Workforce Commissions & Sales Targets',
    category: 'sales',
    planRequired: 'starter',
    description: 'Salesperson revenue targets vs actuals and commission accrual/payout statements.',
    presets: [
      { label: 'Sales Target vs Actual', variant: 'targets_actual' },
      { label: 'Commission Statement', variant: 'commissions' },
      { label: 'Sales by Salesperson Summary', variant: 'seller_summary' },
      { label: 'Sales by Salesperson Detail', variant: 'seller_detail' },
      { label: 'Salesperson Performance', variant: 'seller_performance' },
      { label: 'Customer Coverage by Salesperson', variant: 'seller_coverage' },
      { label: 'Commission Payable Summary', variant: 'commission_payable' },
      { label: 'Employee Master (Commission)', variant: 'employee_rates' },
      { label: 'Pipeline by Salesperson', variant: 'seller_pipeline' },
      { label: 'Top Performers', variant: 'seller_ranking' },
      { label: 'Commission by Salesperson', variant: 'commission_by_seller' },
      { label: 'Commission Changes After Accrual', variant: 'commission_changes' },
      { label: 'Posted Commission Statement', variant: 'commission_accruals' },
      { label: 'Invoice Commission Estimates by Salesperson and Product Attribution', variant: 'commission_seller_products' },
      { label: 'Invoice Commission Estimates by Product Attribution', variant: 'commission_products' },
    ],
  }),
  def({
    id: 'projects_accounting',
    name: 'Project Accounting & Profitability',
    category: 'projects',
    planRequired: 'starter',
    description: 'Project-tagged revenue, expenses, and net profit summary.',
    presets: [
      { label: 'Project Profit & Loss Account', variant: 'project_pnl' },
      { label: 'Project Listing', variant: 'project_listing' },
      { label: 'Project Nominal Activity', variant: 'project_activity' },
      { label: 'Project Payments', variant: 'project_payments' },
      { label: 'Project Receipts', variant: 'project_receipts' },
      { label: 'Project Cash Flow', variant: 'project_cash_flow' },
      { label: 'Project Cash Flow Summary', variant: 'project_cash_summary' },
    ],
  }),
  def({
    id: 'manufacturing_costing',
    name: 'Manufacturing & Assembly Costing',
    category: 'manufacturing',
    planRequired: 'executive',
    description: 'Bill of Materials assembly job costs and finished goods output.',
    presets: [
      { label: 'Assembly Jobs List', variant: 'assembly_jobs' },
      { label: 'Job Component Costs by Finished Product', variant: 'assembly_components' },
      { label: 'Daily Job Cost Summary', variant: 'assembly_costs_daily' },
      { label: 'Job Cost Summary by Finished Product', variant: 'assembly_costs_by_product' },
      { label: 'Assembly Product Quantity Details', variant: 'assembly_quantities' },
      { label: 'Assembly Nominal Activity', variant: 'assembly_nominals' },
      { label: 'Assembly Quantities by Product', variant: 'assembly_quantities_by_product' },
    ],
  }),
  def({
    id: 'budget_variance',
    name: 'Budget vs Actual Variance',
    category: 'management',
    planRequired: 'executive',
    description: 'Fiscal budget allocations vs posted ledger actuals and variance analysis.',
    presets: [
      { label: 'Budget Income Statement', variant: 'budget_variance' },
      { label: 'Budget Profit & Loss Account Detailed', variant: 'budget_profit_detail' },
      { label: 'Profit & Loss Account with Budget Comparative Details', variant: 'budget_profit_comparative' },
      { label: 'Project Profit & Loss Account with Budget Comparative Details', variant: 'project_budget_comparative' },
    ],
  }),
  def({
    id: 'fixed_assets',
    name: 'Fixed Assets & Depreciation Schedules',
    category: 'fixed_assets',
    planRequired: 'executive',
    description: 'Fixed asset capitalization register, accumulated depreciation, and net book value.',
    presets: [
      { label: 'Fixed Asset Register', variant: 'asset_register' },
      { label: 'Fixed Asset Details', variant: 'asset_details' },
      { label: 'Depreciation Details', variant: 'asset_depreciation' },
      { label: 'Depreciation Journals', variant: 'asset_depreciation_journals' },
      { label: 'Disposal Details', variant: 'asset_disposal' },
      { label: 'Disposal Journals', variant: 'asset_disposal_journals' },
    ],
  }),
  def({
    id: 'analytical_crosstab',
    name: 'Analytical 12-Month Pivots',
    category: 'analytical',
    planRequired: 'addon_analytical',
    description: 'Monthly measures for sales, purchases, orders, settlements, banking and Nominals.',
    presets: ANALYTICAL_PRESETS.map(({ label, variant }) => ({ label, variant })),
  }),
  def({
    id: 'governance_audit',
    name: 'Audit Trail & User Access Logs',
    category: 'governance',
    planRequired: 'starter',
    description: 'Immutable append-only audit trail recording creation, posting, and voiding actors.',
    presets: [
      { label: 'Log List Report', variant: 'audit_log' },
      { label: 'User List', variant: 'organization_users' },
    ],
  }),
];

export const TOTAL_REPORT_PRESETS = REPORT_ENGINES.reduce((acc, r) => acc + r.presetCount, 0);

const LEGACY_PRESETS = new Map([
  ['inventory_valuation:inventory valuation', 'stock_valuation'],
  ['sales_register:sales invoice list', 'sales_by_date'],
  ['tax_compliance:annexure j — finished products stock statement (iris)', 'iris_j'],
]);

export function resolveReportVariant(engineId: string, presetName?: string): string {
  const engine = REPORT_ENGINES.find((e) => e.id === engineId);

  if (!engine || engine.presets.length === 0) {
    return 'default';
  }

  if (!presetName) {
    return engine.presets[0]?.variant ?? 'default';
  }

  const key = presetName.trim().toLowerCase();
  const match = engine.presets.find(p => p.label.toLowerCase() === key || p.variant === key);

  return match?.variant ?? LEGACY_PRESETS.get(engineId + ':' + key) ?? 'default';
}

const STATUS_OPTIONS: Record<string, readonly string[]> = {
  sq: ['pending_approval', 'awaiting_acceptance', 'review_rejected', 'customer_declined', 'accepted', 'in_progress', 'ordered', 'invoiced', 'rejected', 'cancelled'],
  so: ['pending_approval', 'rejected', 'approved', 'partially_dispatched', 'dispatched', 'partially_invoiced', 'completed', 'fulfilled'],
  po: ['pending_approval', 'rejected', 'approved', 'partially_fulfilled', 'fulfilled', 'voided'],
  gdn: ['dispatched', 'invoiced', 'cancelled'],
  grn: ['received', 'voided'],
  pdc: PDC_STATUSES,
  assembly: ['completed'],
};

const REPORT_STATUSES: Record<string, readonly string[]> = {
  sq_aged_pending: ['in_progress', 'accepted', 'awaiting_acceptance'], so_aged_pending: ['approved', 'partially_dispatched', 'dispatched', 'partially_invoiced'],
  sq_pending: ['in_progress', 'accepted', 'awaiting_acceptance'], sq_closed: ['ordered', 'invoiced'],
  sq_rejected: ['rejected', 'review_rejected', 'customer_declined'], sq_rejected_detail: ['rejected', 'review_rejected', 'customer_declined'],
  so_rejected: ['rejected'], so_rejected_detail: ['rejected'],
  po_rejected: ['rejected'], po_rejected_detail: ['rejected'],
  so_pending: ['approved', 'partially_dispatched', 'dispatched', 'partially_invoiced'], so_closed: ['completed', 'fulfilled'],
  po_pending: ['approved', 'partially_fulfilled'], po_closed: ['partially_fulfilled', 'fulfilled'],
  po_products: ['approved', 'partially_fulfilled', 'fulfilled'],
  po_by_supplier: ['approved', 'partially_fulfilled', 'fulfilled'],
};

function reportStatuses(family: string, variant: string) {
  if (family === 'grn' || family === 'gdn') {
    if (variant.includes('_pending')) {
      return family === 'grn' ? ['received'] : ['dispatched'];
    }

    if (variant.endsWith('_products')) {
      return family === 'grn' ? ['received'] : ['dispatched', 'invoiced'];
    }
  }

  return REPORT_STATUSES[variant] ?? STATUS_OPTIONS[family] ?? [];
}

export const INVENTORY_MOVEMENTS = [
  'finished_stock', 'opening_stock', 'stock_movement', 'transfer_detail', 'transfer_summary',
  'qty_transaction', 'stock_sales_purchases', 'stock_product_totals', 'adjustment_detail',
];

export function statementDirections(variant: string, accountRole?: 'customer' | 'supplier') {
  const role = accountRole ?? variant.split('_')[0];

  return { incoming: role !== 'supplier', outgoing: role !== 'customer' };
}

export function reportFilters(engineId: string, presetName?: string, dataset?: Parameters<typeof analyticalPreset>[1]) {
  const pivot = engineId === 'analytical_crosstab' ? analyticalPreset(presetName, dataset) : undefined;
  const variant = pivot?.variant ?? resolveReportVariant(engineId, presetName);
  const source = pivot?.source;
  const productPivot = pivot?.group === 'product' || pivot?.group === 'partyProduct';
  const family = variant.split('_')[0] ?? '';
  const taxSales = variant.startsWith('gst_sales_') || variant.startsWith('wht_sales_');
  const taxBills = variant.startsWith('gst_bills_') || variant.startsWith('wht_bills_');
  const rateList = ['wht_rates', 'gst_rates', 'adt_rates', 'fed_rates'].includes(variant);
  const taxProducts = ['gst_sales_rate', 'gst_sales_lines', 'iris_h1'].includes(variant);
  const sales = engineId === 'sales_register' || taxSales || variant.startsWith('wht_advance_');
  const bills = taxBills || variant.startsWith('wht_deductions_')
    || (engineId === 'purchase_payables' && (family === 'bills' || variant === 'fx_bills_detail'));
  const documents = (sales || bills) && (family !== 'wht' || taxSales || taxBills);
  const assembly = engineId === 'manufacturing_costing';
  const assets = engineId === 'fixed_assets';
  const imports = engineId === 'landed_cost_lc';
  const project = engineId === 'projects_accounting' || variant === 'project_budget_comparative';
  const projectBank = ['project_payments', 'project_receipts', 'project_cash_flow', 'project_cash_summary'].includes(variant);
  const nominal = variant === 'landed_cost' || variant === 'nominal_directory' || variant === 'nominal_activities' || variant === 'assembly_nominals' || variant === 'project_activity';
  const invoiceStatement = variant === 'customer_invoice_statement_detail';
  const includeOpening = variant.startsWith('combined_statement') || (projectBank && variant !== 'project_cash_summary')
    || variant === 'project_activity' || variant === 'bank_grouped';
  const order = engineId === 'order_pipeline';
  const note = engineId === 'fulfillment_notes';
  const serial = engineId === 'serial_trace';
  const inventory = engineId === 'inventory_valuation';
  const warehouseStock = inventory && !['products_list', 'price_list', 'multi_unit_price', 'product_rates'].includes(variant);
  const bank = engineId === 'cash_bank_reconciliation';
  const salesAnalysis = sales && (variant.endsWith('_performance') || variant.endsWith('_field') || variant.endsWith('_recency'));
  const workforce = engineId === 'workforce_commissions' || variant === 'sales_customer_performance';
  const sellerCustomer = ['seller_detail', 'seller_coverage', 'commission_by_seller', 'commission_seller_products'].includes(variant);
  const ledger = engineId === 'financial_statements' || engineId === 'ledger_activity';
  const scope = REPORT_ENGINES.find(e => e.id === engineId)?.partyScope;
  const balanceSummary = engineId === 'party_statements' && variant.endsWith('_summary');
  const stockRisk = ['shelf_warranty', 'fefo_expiry', 'quarantine_stock'].includes(variant);
  const datedBalance = ['balance_sheet', 'trial_balance'].includes(variant);
  const asOf = stockRisk || (warehouseStock && !INVENTORY_MOVEMENTS.includes(variant)) || family === 'aged' || ['commission_payable', 'commission_changes'].includes(variant) || ['balance_sheet', 'trial_balance', 'stock_valuation', 'bank_balances', 'serial_stock', 'serial_reconciliation', 'stock_quantity'].includes(variant)
    || balanceSummary;

  function partyScope(): ReportEngineDefinition['partyScope'] {
    if (sales || source && ['sales', 'salesOrders', 'receipts', 'salesReceipts'].includes(source)) {
      return 'customer';
    }

    if (imports || bills || source && ['purchases', 'purchaseOrders', 'payments', 'billsPayments', 'billNominals'].includes(source)) {
      return 'supplier';
    }

    if (engineId === 'party_statements' && (family === 'supplier' || family === 'customer')) {
      return family;
    }

    if (sellerCustomer) {
      return 'customer';
    }

    if (order || note) {
      return family === 'po' || family === 'grn' ? 'supplier' : 'customer';
    }

    if (['pdc_customer', 'customer_summary', 'bank_sales_receipts'].includes(variant)) {
      return 'customer';
    }

    if (['pdc_supplier', 'supplier_summary', 'bank_supplier_payments'].includes(variant)) {
      return 'supplier';
    }

    if (bank && family !== 'pdc') {
      return undefined;
    }

    return scope;
  }

  function fieldSource() {
    if (engineId === 'party_statements' && variant.startsWith('combined_')) {
      return 'parties' as const;
    }

    if (inventory || serial || (salesAnalysis && variant.startsWith('sales_product_'))) {
      return 'products' as const;
    }

    if (imports || taxBills || taxSales || pivot || engineId === 'sales_register' || sellerCustomer || engineId === 'receivables_aging' || engineId === 'purchase_payables' ||
      engineId === 'party_statements' || order || note) {
      const type = partyScope();

      if (type === 'supplier' || type === 'customer') {
        return type === 'supplier' ? 'suppliers' as const : 'customers' as const;
      }
    }

    return undefined;
  }

  const detailGroup = ['sales_by_date', 'sales_detail', 'sales_unpaid', 'sales_partial', 'bills_unpaid', 'bills_partial',
    'receipts_register', 'receipts_by_creation', 'receipts_allocations', 'receipts_unallocated', 'payments_register', 'payments_allocations',
    'payments_unallocated', 'aged_debtors_detail', 'aged_creditors_detail',
    'so_rejected', 'so_rejected_detail', 'po_rejected', 'po_rejected_detail',
    'sq_by_date', 'sq_detail', 'so_by_date', 'so_detail', 'po_by_date', 'po_detail',
    'grn_register', 'grn_by_date', 'gdn_register', 'grn_pending', 'gdn_pending',
    'grn_detail', 'gdn_detail', 'grn_pending_detail', 'gdn_pending_detail'].includes(variant);
  const productGroup = detailGroup && ((order || note) && variant.endsWith('_detail') || variant === 'sales_detail');
  const category = salesAnalysis || invoiceStatement || assembly || productPivot || taxProducts || inventory || order || note
    || variant.startsWith('bills_products_') || ['sales_detail', 'sales_party_lines', 'sales_customer_products', 'sales_invoice_lines',
      'sales_products', 'sales_categories', 'sales_batches', 'sales_customer_history'].includes(variant);
  const directory = variant.endsWith('_directory');
  const dates = engineId === 'warranty_claims_rma' || imports || engineId === 'budget_variance' || assembly || assets || (project && variant !== 'project_listing') || variant === 'audit_log' || (workforce && variant !== 'employee_rates') || Boolean(pivot) || warehouseStock || (engineId === 'party_statements' && !directory) || ledger || sales || bank || note || order || serial || asOf ||
    ['purchase_payables', 'receivables_aging', 'tax_compliance', 'wht_compliance'].includes(engineId);

  return {
    variant, pivot, serial, asOf, datedBalance, dates: !rateList && variant !== 'nominal_directory' && dates, workforce, assets, project, nominal, includeOpening,
    fieldSummary: salesAnalysis && variant.endsWith('_field'), assemblyMovement: variant.startsWith('assembly_quantities'), detailGroup, productGroup,
    saleType: ['seller_summary', 'seller_detail'].includes(variant), fieldSource: fieldSource(),
    excludeZero: balanceSummary || variant === 'sales_customer_field',
    combined: engineId === 'party_statements' && family === 'combined',
    partyActivity: engineId === 'party_statements' && variant.endsWith('_activity'),
    includePdc: engineId === 'party_statements' && !directory && !invoiceStatement && variant !== 'customer_outstanding',
    comparative: ['profit_and_loss_comparative', 'recovery_comparative'].includes(variant),
    sales: sales || ['sales', 'salesOrders', 'receipts', 'salesReceipts'].includes(source ?? '') || invoiceStatement || ['customer_outstanding', 'customer_summary', 'customer_activity', 'customer_statement', 'customer_statement_detail',
      'receipts_by_creation', 'recovery_comparative', 'commission_seller_products'].includes(variant) || variant.startsWith('receipts_invoice_recovery'),
    bills: imports || bills || ['purchases', 'purchaseOrders', 'payments', 'billsPayments', 'billNominals'].includes(source ?? '') || ['supplier_summary', 'supplier_activity', 'supplier_statement', 'supplier_statement_detail'].includes(variant),
    bank: bank || projectBank || Boolean(source?.startsWith('bank')),
    rateCode: rateList || variant === 'wht_deductions_rate' || variant.startsWith('wht_bills_deductions_'),
    regionCode: rateList, party: partyScope(),
    docType: invoiceStatement || (documents && !variant.endsWith('_recency') && !variant.includes('_deductions_')) || ['sales', 'purchases', 'billNominals'].includes(source ?? ''),
    numbers: !pivot && (documents || order || note || family === 'receipts' || family === 'payments'),
    inventory: category || serial, product: category || serial,
    warehouse: warehouseStock || note || serial,
    businessUnit: (engineId === 'sales_register' && variant !== 'sales_opening') || (ledger && variant !== 'nominal_directory') || family === 'sq' || family === 'so',
    statuses: directory ? ['active', 'inactive'] : reportStatuses(family, variant),
  };
}

export type ReportSort = { key: string; direction: 'asc' | 'desc' };

const compareReportText = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function sortReportRows<T extends Record<string, string | number | null>>(rows: T[], sort?: ReportSort) {
  if (!sort) {
    return rows;
  }

  const direction = sort.direction === 'asc' ? 1 : -1;

  const compare = (a: T, b: T) => {
    const x = a[sort.key];
    const y = b[sort.key];

    if (typeof x === 'number' && typeof y === 'number') {
      return direction * (x - y);
    }

    return direction * compareReportText.compare(String(x ?? ''), String(y ?? ''));
  };

  if (typeof rows[0]?.groupTotal !== 'number') {
    return [...rows].sort(compare);
  }

  const groups: [T, ...T[]][] = [];

  for (const row of rows) {
    const last = groups.at(-1);

    if (last && row.groupTotal === null) {
      last.push(row);
    } else {
      groups.push([row]);
    }
  }

  if (['groupLabel', 'groupTotal', 'pdcIn', 'pdcOut'].includes(sort.key)) {
    return groups.sort(([a], [b]) => compare(a, b)).flat();
  }

  return groups.flatMap(group => {
    const { groupTotal, pdcIn, pdcOut } = group[0];

    return group.sort(compare).map((row, index) => ({
      ...row, groupTotal: index === 0 ? groupTotal : null,
      ...pdcIn === undefined ? {} : { pdcIn: index === 0 ? pdcIn : null },
      ...pdcOut === undefined ? {} : { pdcOut: index === 0 ? pdcOut : null },
    }));
  });
}
