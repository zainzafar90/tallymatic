export interface ReportEngineDefinition {
  id: string;
  name: string;
  category:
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
  presetCount: number;
  planRequired: 'starter' | 'prime' | 'advanced_plus' | 'executive' | 'addon_analytical';
  supportsCashBasis?: boolean;
  description: string;
  samplePresets: string[];
}

/**
 * All 399 Octal Accounts report listings across 33 families collapsed into 22
 * parameterized SQL report engines, plus Tallymatic's native Business Unit &
 * Warranty/Claims engines. Every report declares its plan entitlement upfront
 * (eliminating Octal's run-time upgrade ambush).
 */
export const REPORT_ENGINES: ReportEngineDefinition[] = [
  {
    id: 'financial_statements',
    name: 'Financial Statements (P&L, Balance Sheet, Trial Balance)',
    category: 'management',
    presetCount: 23,
    planRequired: 'starter',
    supportsCashBasis: true,
    description: 'Accrual and Cash-Basis P&L (Summary/Detailed), Income Statement, Balance Sheet, Periodic BS/TB, 6-Column Trial Balance, Expenses Nominal Summary.',
    samplePresets: ['Trial Balance', 'Trial Balance (6 Columns)', 'Profit & Loss Account', 'Balance Sheet', 'Profit & Loss Account (Cash Accounting)', 'Balance Sheet (Cash Accounting)'],
  },
  {
    id: 'ledger_activity',
    name: 'General Ledger & Journal Day Book',
    category: 'management',
    presetCount: 5,
    planRequired: 'starter',
    supportsCashBasis: true,
    description: 'Nominal Activities with running balance and drill-through to vouchers & FIFO layers, Journal Day Book, Nominal Accounts List.',
    samplePresets: ['Nominal Activities', 'Journal Day Book', 'Nominal Accounts List', 'Nominal Activities (Cash Accounting)'],
  },
  {
    id: 'business_unit_settlement',
    name: 'Business Units — Tranche Cash, AR & Partner Settlement',
    category: 'business_units',
    presetCount: 8,
    planRequired: 'starter',
    description: 'Per-division P&L, Pro-Rata/Waterfall Cash Collected, Open Division AR Aging, Shop Cashbox Owes Division X, Inter-Division Clearing Ledger.',
    samplePresets: ['Division Cash Collected (Realized)', 'Division Open Receivables & Aging', 'Shop Cashbox Settlement Summary', 'Inter-Division Clearing Ledger', 'Division Profit & Loss'],
  },
  {
    id: 'warranty_claims_rma',
    name: 'Shelf-Warranty Alerts, Claims & Supplier RMA',
    category: 'inventory',
    presetCount: 6,
    planRequired: 'starter',
    description: 'Sitting-stock Supplier Shelf-Warranty countdown (30d/15d/7d/Expired), Physical FEFO Expiry alerts, Customer Claims, Quarantine Stock, Supplier RMA Recovery.',
    samplePresets: ['Expiring Supplier Shelf-Warranty Stock', 'Physical Shelf-Life FEFO Alerts', 'Customer Warranty Claims Register', 'Open Supplier RMA Recovery', 'Quarantine Claim Stock Valuation'],
  },
  {
    id: 'sales_register',
    name: 'Sales & Credit Notes Register',
    category: 'sales',
    presetCount: 28,
    planRequired: 'starter',
    description: 'Sales Invoices/Credits by Date, Customer, Product, Project, Invoice, FX, and Recovery Detail.',
    samplePresets: ['Sale Invoices/Credits (By Date)', 'Sale Invoices/Credits (By Customer)', 'Sale Summary (By Customers)', 'Fx Sales/Credits Detail'],
  },
  {
    id: 'receivables_aging',
    name: 'Receivables, Recovery & Aged Debtors',
    category: 'sales',
    presetCount: 23,
    planRequired: 'starter',
    description: 'Unpaid/Part-Paid Invoices, Sales Recovery, Unallocated Receipts, Aged Debtors Detail/Summary, Customer PDCs.',
    samplePresets: ['Aged Debtors Summary', 'Unpaid Sale Invoices/Credits (By Customer)', 'Unallocated Sales Recovery (By Customer)', 'Customer Post-Dated Cheques'],
  },
  {
    id: 'party_statements',
    name: 'Customer, Supplier & Combined Statements',
    category: 'sales',
    presetCount: 21,
    planRequired: 'starter',
    description: 'Style 1/2 Statements, Invoice-Detail Statements, Outstanding Items, and Combined Customer+Supplier Contra Statements.',
    samplePresets: ['Customer Statement (Invoice Detail)', 'Supplier Statement', 'Combined Account Statement', 'Combined Account Balances Summary'],
  },
  {
    id: 'order_pipeline',
    name: 'Quotations, Sales Orders & Purchase Orders',
    category: 'sales',
    presetCount: 38,
    planRequired: 'starter',
    description: '3-way Ordered/Received/Billed/Open tracking across SQ, SO, and PO by Date, Party, Status, Product, Closed/Pending/Overbilled/Rejected.',
    samplePresets: ['Sale Orders Detail Pending', 'Purchase Orders Detail Pending', 'Purchase Orders Detail OverBilled', 'Aged Sale Quotations Detail'],
  },
  {
    id: 'fulfillment_notes',
    name: 'GDN & GRN Fulfillment Registers',
    category: 'inventory',
    presetCount: 32,
    planRequired: 'starter',
    description: 'Goods Dispatch Notes & Goods Receipt Notes by Date, Party, Product, Location, plus Pending-Invoice GDN & Pending-Bill GRN.',
    samplePresets: ['Goods Dispatch Note (By Date)', 'Pending Invoice GDN (By Customer)', 'Goods Receipt Note (By Supplier)', 'Pending Bill GRN (By Location)'],
  },
  {
    id: 'purchase_payables',
    name: 'Purchases, Payables & Aged Creditors',
    category: 'purchases',
    presetCount: 30,
    planRequired: 'starter',
    description: 'Supplier Bills/Credits, Unpaid/Part-Paid Bills, Supplier Payments, Unallocated Payments, Aged Creditors, Supplier PDCs.',
    samplePresets: ['Purchase Bills/Credits (By Supplier)', 'Aged Creditors Summary', 'Unallocated Supplier Payments', 'Supplier Post-Dated Cheques'],
  },
  {
    id: 'cash_bank_reconciliation',
    name: 'Cash, Bank & Reconciliation Suite',
    category: 'cash_bank',
    presetCount: 15,
    planRequired: 'starter',
    description: 'Bank Balances, Bank Activity (by Type/Group/Project), Transfers, Reconciled/Unreconciled Items, Bank Reconciliation, PDCs.',
    samplePresets: ['Bank Balances', 'Bank Reconciliation', 'Bank Un-Reconciled Items', 'Post-Dated Cheques'],
  },
  {
    id: 'inventory_valuation',
    name: 'Inventory Stock, Valuation & Movement',
    category: 'inventory',
    presetCount: 36,
    planRequired: 'starter',
    description: 'FIFO Stock Valuation (by Location/Batch), Stock Movement, Product Performance, Out/Low Stock, Aged Stock, Transfers, Multi-Unit Price Lists.',
    samplePresets: ['Stock Valuation (By Location)', 'Product Stock (By Location / Batch)', 'Stock Movement', 'Low Stock', 'Aged Product (By Sale)'],
  },
  {
    id: 'serial_trace',
    name: 'Serial & Lot Traceability',
    category: 'inventory',
    presetCount: 4,
    planRequired: 'executive',
    description: 'End-to-end forward and backward recall traceability by serial/IMEI/stamp and batch code.',
    samplePresets: ['Serial Stock', 'Serial Trace', 'Serial Sales', 'Serial Reconciliation'],
  },
  {
    id: 'landed_cost_lc',
    name: 'Landed Cost & Letter of Credit',
    category: 'purchases',
    presetCount: 2,
    planRequired: 'advanced_plus',
    description: 'Proportional customs/freight/clearing allocation detail and LC margin/maturity statement.',
    samplePresets: ['Landed Cost Detail', 'Letter of Credit Statement'],
  },
  {
    id: 'tax_compliance',
    name: 'GST, ADT & FED Tax Compliance + IRIS Annexures',
    category: 'taxation',
    presetCount: 37,
    planRequired: 'starter',
    description: 'Sales/Purchase GST, ADT, FED registers, Return Summaries, Tax Schedules, plus Pakistan IRIS Annexure H1 & Annexure J.',
    samplePresets: ['GST Return Summary', 'GST Return Detailed', 'Annexure H1 — All Products Stock Statement (IRIS)', 'Annexure J — Finished Products Stock Statement (IRIS)', 'ADT Sales Invoice', 'FED Sales Invoice'],
  },
  {
    id: 'wht_compliance',
    name: 'Customer & Supplier Withholding Tax (WHT)',
    category: 'taxation',
    presetCount: 22,
    planRequired: 'starter',
    description: 'Settlement WHT deductions, FBR WHT payment logs, deduction vs payment reconciliation by Month/Party/Rate, WHT Rates List.',
    samplePresets: ['Bills with WHT Deductions (By Date)', 'WHT Deduction and Payment Summary (By Month)', 'WHT FBR Payments (By Supplier)', 'WHT Rates List'],
  },
  {
    id: 'workforce_commissions',
    name: 'Workforce Commissions & Sales Targets',
    category: 'sales',
    presetCount: 10,
    planRequired: 'starter',
    description: 'Salesperson revenue/count targets vs actuals, commission statements, payable summary, customer coverage, pipeline.',
    samplePresets: ['Sales Target vs Actual', 'Commission Statement', 'Salesperson Performance', 'Top Performers'],
  },
  {
    id: 'projects_accounting',
    name: 'Project Accounting & Profitability',
    category: 'projects',
    presetCount: 7,
    planRequired: 'starter',
    description: 'Project Listing, Project Nominal Activity, Project P&L, Project Receipts/Payments, Project Cash Flow.',
    samplePresets: ['Project Profit & Loss Account', 'Project Cash Flow Summary', 'Project Nominal Activity'],
  },
  {
    id: 'manufacturing_costing',
    name: 'Manufacturing & Assembly Costing',
    category: 'manufacturing',
    presetCount: 7,
    planRequired: 'executive',
    description: 'Assembly Jobs List, Job Cost Summary & Detail by Finished Product, Material Usage Variance, Assembly Nominal Activity.',
    samplePresets: ['Assembly Jobs List', 'Job Cost Details By Finished Product', 'Assembly Nominal Activity'],
  },
  {
    id: 'budget_variance',
    name: 'Budget vs Actual Variance',
    category: 'management',
    presetCount: 4,
    planRequired: 'executive',
    description: 'Budget Income Statement, Detailed Budget P&L, Comparative P&L & Project Budget Variance.',
    samplePresets: ['Budget Income Statement', 'Profit & Loss Account with Budget Comparative Details'],
  },
  {
    id: 'fixed_assets',
    name: 'Fixed Assets & Depreciation Schedules',
    category: 'fixed_assets',
    presetCount: 6,
    planRequired: 'executive',
    description: 'Fixed Asset Register, Depreciation Details & Journals, Disposal Details & Gain/Loss Journals.',
    samplePresets: ['Fixed Asset Register', 'Depreciation Details', 'Disposal Details'],
  },
  {
    id: 'analytical_crosstab',
    name: 'Analytical 12-Month Dual-Measure Pivots',
    category: 'analytical',
    presetCount: 63,
    planRequired: 'addon_analytical',
    description: '63 analytical datasets (Sales, SO, Bills, PO, Bank, Inventory, Management) with 12 monthly columns, annual totals, and dual-measure comparisons.',
    samplePresets: ['Sales Data', 'Bills Data', 'Product Sale Summary Double Data By Year', 'Nominal Transactions Data'],
  },
  {
    id: 'governance_audit',
    name: 'Audit Trail & User Access Logs',
    category: 'governance',
    presetCount: 2,
    planRequired: 'starter',
    description: 'Immutable field-diff audit log separating login, approval, posting, and reversal actors; User List.',
    samplePresets: ['Log List Report', 'User List'],
  },
];

export const TOTAL_REPORT_PRESETS = REPORT_ENGINES.reduce((acc, r) => acc + r.presetCount, 0);
