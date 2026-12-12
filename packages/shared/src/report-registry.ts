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
      { label: 'Sale Quotations Summary By Customer', variant: 'sq_by_customer' },
      { label: 'Rejected Sale Quotations', variant: 'sq_rejected' },
      { label: 'Rejected Sale Quotations Detail', variant: 'sq_rejected_detail' },
      { label: 'Sale Orders By Date', variant: 'so_by_date' },
      { label: 'Sale Orders By Status', variant: 'so_by_status' },
      { label: 'Sale Orders Detail By Date', variant: 'so_detail' },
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
    description: 'Output/Input GST Return Summary and Pakistan FBR IRIS Annexure H1 & J registers.',
    presets: [
      { label: 'GST Return Summary', variant: 'gst_summary' },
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

  if (engineId === 'tax_compliance' && presetName.trim().toLowerCase() === 'annexure j — finished products stock statement (iris)') {
    return 'iris_j';
  }

  const exact = engine.presets.find((p) => p.label.toLowerCase() === presetName.trim().toLowerCase());

  if (exact) {
    return exact.variant;
  }

  const variantMatch = engine.presets.find((p) => p.variant === presetName.trim().toLowerCase());

  return variantMatch?.variant ?? engine.presets[0]?.variant ?? 'default';
}

const STATUS_OPTIONS: Record<string, readonly string[]> = {
  sq: ['in_progress', 'ordered', 'invoiced', 'rejected', 'cancelled'],
  so: ['approved', 'dispatched', 'completed', 'fulfilled'],
  po: ['approved', 'partially_fulfilled', 'fulfilled', 'voided'],
  gdn: ['dispatched', 'invoiced', 'cancelled'],
  grn: ['received', 'voided'],
  pdc: PDC_STATUSES,
};

export const INVENTORY_MOVEMENTS = [
  'finished_stock', 'opening_stock', 'stock_movement', 'transfer_detail', 'transfer_summary',
  'qty_transaction', 'stock_sales_purchases', 'stock_product_totals', 'adjustment_detail',
];

export function reportFilters(engineId: string, presetName?: string) {
  const variant = resolveReportVariant(engineId, presetName);
  const family = variant.split('_')[0] ?? '';
  const sales = engineId === 'sales_register';
  const bills = engineId === 'purchase_payables' && (family === 'bills' || variant === 'fx_bills_detail');
  const order = engineId === 'order_pipeline';
  const note = engineId === 'fulfillment_notes';
  const serial = engineId === 'serial_trace';
  const inventory = engineId === 'inventory_valuation';
  const warehouseStock = inventory && !['products_list', 'price_list', 'multi_unit_price', 'product_rates'].includes(variant);
  const bank = engineId === 'cash_bank_reconciliation';
  const ledger = engineId === 'financial_statements' || engineId === 'ledger_activity';
  const scope = REPORT_ENGINES.find(e => e.id === engineId)?.partyScope;
  const asOf = (warehouseStock && !INVENTORY_MOVEMENTS.includes(variant)) || family === 'aged' || ['balance_sheet', 'stock_valuation', 'bank_balances', 'serial_stock', 'serial_reconciliation', 'stock_quantity'].includes(variant)
    || (engineId === 'party_statements' && variant.endsWith('_summary'));

  function partyScope(): ReportEngineDefinition['partyScope'] {
    if (engineId === 'party_statements' && (family === 'supplier' || family === 'customer')) {
      return family;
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

  const directory = variant.endsWith('_directory');
  const dates = warehouseStock || (engineId === 'party_statements' && !directory) || ledger || sales || bank || note || order || serial || asOf ||
    ['purchase_payables', 'receivables_aging', 'tax_compliance', 'wht_compliance', 'projects_accounting'].includes(engineId);

  return {
    variant, sales, bills, bank, serial, asOf, dates,
    party: partyScope(),
    numbers: sales || bills || order || note || family === 'receipts' || family === 'payments',
    inventory, product: inventory || variant.startsWith('bills_products_') || order || note || serial || ['sales_detail', 'sales_party_lines', 'sales_customer_products', 'sales_invoice_lines',
      'sales_products', 'sales_categories', 'sales_batches', 'sales_customer_history'].includes(variant),
    warehouse: warehouseStock || note || serial,
    businessUnit: (sales && variant !== 'sales_opening') || ledger || family === 'sq' || family === 'so',
    statuses: directory ? ['active', 'inactive'] : STATUS_OPTIONS[family] ?? [],
  };
}

export type ReportSort = { key: string; direction: 'asc' | 'desc' };

const compareReportText = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function sortReportRows<T extends Record<string, string | number | null>>(rows: T[], sort?: ReportSort) {
  if (!sort) {
    return rows;
  }

  const direction = sort.direction === 'asc' ? 1 : -1;

  return [...rows].sort((a, b) => {
    const x = a[sort.key];
    const y = b[sort.key];

    if (typeof x === 'number' && typeof y === 'number') {
      return direction * (x - y);
    }

    return direction * compareReportText.compare(String(x ?? ''), String(y ?? ''));
  });
}
