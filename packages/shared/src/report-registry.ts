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
    ],
  }),
  def({
    id: 'receivables_aging',
    partyScope: 'customer',
    name: 'Receivables, Recovery & Aged Debtors',
    category: 'sales',
    planRequired: 'starter',
    description: 'Historical point-in-time Aged Debtors Summary and open customer receivable buckets.',
    presets: [{ label: 'Aged Debtors Summary', variant: 'aged_debtors' }],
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
    ],
  }),
  def({
    id: 'fulfillment_notes',
    name: 'GDN & GRN Fulfillment Registers',
    category: 'inventory',
    planRequired: 'starter',
    description: 'Goods Dispatch Notes (GDN) and Goods Receipt Notes (GRN) fulfillment tracking.',
    presets: [
      { label: 'Goods Dispatch Note (By Date)', variant: 'gdn_register' },
      { label: 'Goods Receipt Note (By Supplier)', variant: 'grn_register' },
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
    ],
  }),
  def({
    id: 'cash_bank_reconciliation',
    name: 'Cash, Bank & Reconciliation Suite',
    category: 'cash_bank',
    planRequired: 'starter',
    description: 'Live Cashbox & Bank account balances, statement reconciliation, and Post-Dated Cheques.',
    presets: [
      { label: 'Bank Balances', variant: 'bank_balances' },
      { label: 'Post-Dated Cheques', variant: 'pdc_register' },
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
    presets: [{ label: 'Serial & Lot Trace', variant: 'serial_trace' }],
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
    description: 'Output/Input GST Return Summary and Pakistan FBR IRIS Annexure H1 & J registers.',
    presets: [
      { label: 'GST Return Summary', variant: 'gst_summary' },
      { label: 'Annexure H1 — All Products Stock Statement (IRIS)', variant: 'iris_h1' },
      { label: 'Annexure J — Finished Products Stock Statement (IRIS)', variant: 'iris_j' },
    ],
  }),
  def({
    id: 'wht_compliance',
    name: 'Customer & Supplier Withholding Tax (WHT)',
    category: 'taxation',
    planRequired: 'starter',
    description: 'Withholding tax deductions on settlements and FBR WHT payment logs.',
    presets: [{ label: 'WHT Deduction and Payment Summary', variant: 'wht_summary' }],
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
    ],
  }),
  def({
    id: 'projects_accounting',
    name: 'Project Accounting & Profitability',
    category: 'projects',
    planRequired: 'starter',
    description: 'Project-tagged revenue, expenses, and net profit summary.',
    presets: [{ label: 'Project Profit & Loss Account', variant: 'project_pnl' }],
  }),
  def({
    id: 'manufacturing_costing',
    name: 'Manufacturing & Assembly Costing',
    category: 'manufacturing',
    planRequired: 'executive',
    description: 'Bill of Materials assembly job costs and finished goods output.',
    presets: [{ label: 'Assembly Jobs List', variant: 'assembly_jobs' }],
  }),
  def({
    id: 'budget_variance',
    name: 'Budget vs Actual Variance',
    category: 'management',
    planRequired: 'executive',
    description: 'Fiscal budget allocations vs posted ledger actuals and variance analysis.',
    presets: [{ label: 'Budget Income Statement', variant: 'budget_variance' }],
  }),
  def({
    id: 'fixed_assets',
    name: 'Fixed Assets & Depreciation Schedules',
    category: 'fixed_assets',
    planRequired: 'executive',
    description: 'Fixed asset capitalization register, accumulated depreciation, and net book value.',
    presets: [{ label: 'Fixed Asset Register', variant: 'asset_register' }],
  }),
  def({
    id: 'analytical_crosstab',
    name: 'Analytical 12-Month Pivots',
    category: 'analytical',
    planRequired: 'addon_analytical',
    description: '12-month monthly cross-tab pivots for Sales and Purchase Bills.',
    presets: [
      { label: 'Sales Data (12-Month Pivot)', variant: 'sales_pivot' },
      { label: 'Bills Data (12-Month Pivot)', variant: 'bills_pivot' },
    ],
  }),
  def({
    id: 'governance_audit',
    name: 'Audit Trail & User Access Logs',
    category: 'governance',
    planRequired: 'starter',
    description: 'Immutable append-only audit trail recording creation, posting, and voiding actors.',
    presets: [{ label: 'Log List Report', variant: 'audit_log' }],
  }),
];

export const TOTAL_REPORT_PRESETS = REPORT_ENGINES.reduce((acc, r) => acc + r.presetCount, 0);

export function resolveReportVariant(engineId: string, presetName?: string): string {
  const engine = REPORT_ENGINES.find((e) => e.id === engineId);

  if (!engine || engine.presets.length === 0) {
    return 'default';
  }

  if (!presetName) {
    return engine.presets[0]?.variant ?? 'default';
  }

  const exact = engine.presets.find((p) => p.label.toLowerCase() === presetName.trim().toLowerCase());

  if (exact) {
    return exact.variant;
  }

  const variantMatch = engine.presets.find((p) => p.variant === presetName.trim().toLowerCase());

  return variantMatch?.variant ?? engine.presets[0]?.variant ?? 'default';
}
