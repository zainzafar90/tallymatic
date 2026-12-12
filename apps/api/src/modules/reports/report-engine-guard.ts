import { analyticalPreset, REPORT_ENGINES, reportFilters, resolveReportVariant } from '@tezaccount/shared';
import { DomainError, ForbiddenError, NotFoundError } from '../../infra/errors.js';
import type { ReportRunRequest } from './report-types.js';

const ENGINE_BY_ID = new Map(REPORT_ENGINES.map((e) => [e.id, e]));

export function requireEngineForRequest(req: ReportRunRequest) {
  const engine = ENGINE_BY_ID.get(req.engineId);

  if (!engine) {
    throw new NotFoundError(`Unknown report engine: ${req.engineId}`);
  }

  if (req.presetName && resolveReportVariant(req.engineId, req.presetName) === 'default') {
    throw new DomainError('Unknown preset for the selected report', 400, 'UNKNOWN_REPORT_PRESET');
  }

  if (req.partyId && !reportFilters(req.engineId, req.presetName, req.dataset).party) {
    throw new DomainError(`Report "${engine.name}" does not support a party filter`, 400, 'PARTY_FILTER_UNSUPPORTED');
  }

  return engine;
}

export function requirePartyReportAccess(variant: string, hasAny: (keys: string[]) => boolean) {
  if (variant.startsWith('receipts_invoice_recovery') && !hasAny(['sales_reports']) &&
    !(hasAny(['sales_invoices']) && hasAny(['tranche_receipts']))) {
    throw new ForbiddenError('Invoice recovery requires sales reports or both Invoice and Receipt access');
  }

  if (ENGINE_BY_ID.get('workforce_commissions')?.presets.some(p => p.variant === variant) && !hasAny(['workforce_reports'])) {
    throw new ForbiddenError('Workforce reports require workforce_reports:view permission');
  }

  const resources: Record<string, string[]> = {
    customer_summary: ['customers', 'sales_reports', 'sales_invoices', 'combined_statements'],
    supplier_summary: ['suppliers'],
    customer_directory: ['customers', 'sales_reports'],
    supplier_directory: ['suppliers', 'purchase_reports'],
    supplier_activity: ['suppliers'],
    supplier_statement: ['suppliers'],
    supplier_statement_detail: ['suppliers'],
  };
  const combined = variant === 'combined_activity' || variant.startsWith('combined_statement');
  const statement = combined || ['customer_statement', 'customer_statement_detail', 'customer_outstanding',
    'customer_activity', 'customer_invoice_statement_detail'].includes(variant);
  const required = statement ? ['sales_invoices', 'tranche_receipts', 'combined_statements'] : resources[variant === 'combined_summary' ? 'customer_summary' : variant];

  if (combined && !hasAny(['suppliers'])) {
    throw new ForbiddenError('Party report requires permission to view suppliers');
  }

  if (required && !hasAny(required)) {
    throw new ForbiddenError('Party report requires permission to view ' + required.join(' or '));
  }
}

export function requireAnalyticalAccess(req: ReportRunRequest, hasAny: (keys: string[]) => boolean) {
  const pivot = analyticalPreset(req.presetName, req.dataset);

  if (!pivot) {
    throw new DomainError('Unknown analytical preset', 400, 'INVALID_REPORT_PRESET');
  }

  const source = pivot.source;
  const sales = ['sales', 'salesOrders', 'receipts', 'salesReceipts'].includes(source);
  const purchases = ['purchases', 'purchaseOrders', 'payments', 'billsPayments', 'billNominals'].includes(source);

  if ((sales || source === 'trade') && !hasAny(['sales_reports', 'general_reports', 'analytical_reports'])) {
    throw new ForbiddenError('Sales analysis requires sales report access');
  }

  if ((purchases || source === 'trade') && !hasAny(['purchase_reports', 'general_reports', 'analytical_reports'])) {
    throw new ForbiddenError('Purchase analysis requires purchase report access');
  }

  if (source.startsWith('bank') && !hasAny(['bank_reports', 'bank_accounts'])) {
    throw new ForbiddenError('Banking reports require bank_reports:view or bank_accounts:view permission');
  }

  if (['nominal', 'expenses', 'profit', 'projectProfit', 'billNominals'].includes(source) && !hasAny(['trial_balance', 'general_reports'])) {
    throw new ForbiddenError('Nominal analysis requires financial report access');
  }

  return { pivot, requiresCost: !sales };
}

export function requireOperationsAccess(engine: string, variant: string, hasAny: (keys: string[]) => boolean) {
  if (variant === 'organization_users' && !hasAny(['user_policies'])) {
    throw new ForbiddenError('User List requires user_policies:view permission');
  }

  if (engine === 'governance_audit' && variant !== 'organization_users' && !hasAny(['audit_log'])) {
    throw new ForbiddenError('Audit log report requires owner, manager, or audit_log:view permission');
  }

  if (engine === 'cash_bank_reconciliation' && !hasAny(['bank_reports', 'bank_accounts'])) {
    throw new ForbiddenError('Banking reports require bank_reports:view or bank_accounts:view permission');
  }

  if (engine === 'financial_statements' && !hasAny(['trial_balance', 'general_reports'])
    && !(variant === 'nominal_directory' && hasAny(['coa_nominals']))) {
    throw new ForbiddenError('Financial statements require trial_balance:view or general_reports:view permission');
  }

  if (engine === 'order_pipeline' && variant.includes('_rejected')) {
    const scope = variant.startsWith('po_') ? 'purchase_orders' : 'sales_orders';

    if (!hasAny([variant.startsWith('sq_') ? 'sales_quotations' : scope])) {
      throw new ForbiddenError('Rejected orders require access to the source register');
    }
  }

  if (engine === 'ledger_activity' && !hasAny(['gl_daybook', 'general_reports'])) {
    throw new ForbiddenError('Ledger activity reports require gl_daybook:view or general_reports:view permission');
  }

  if (engine === 'budget_variance' && !hasAny(['budget_plans', 'budget_variance'])) {
    throw new ForbiddenError('Budget reports require budget access');
  }

  if (variant === 'project_budget_comparative' && !hasAny(['project_pnl'])) {
    throw new ForbiddenError('Project budget reports require access to Project Profit & Loss');
  }

  if (engine === 'landed_cost_lc' && !hasAny(variant === 'lc_statement'
    ? ['lc_reports', 'lc_register'] : ['landed_cost_reports', 'landed_cost_vouchers'])) {
    throw new ForbiddenError('Import reports require access to the corresponding import records');
  }

  if (engine === 'fixed_assets') {
    let source = 'asset_register';

    if (variant.startsWith('asset_depreciation')) {
      source = 'depreciation_runs';
    } else if (variant.startsWith('asset_disposal')) {
      source = 'asset_disposals';
    }

    if (!hasAny(['asset_reports', source])) {
      throw new ForbiddenError('Fixed asset reports require ' + source + ' or asset_reports access');
    }
  }

  if (engine === 'manufacturing_costing' && !hasAny(['assembly_jobs', 'assembly_costing'])) {
    throw new ForbiddenError('Assembly reports require assembly_jobs or assembly_costing access');
  }

  if (engine === 'projects_accounting' && !hasAny(variant === 'project_listing' ? ['project_master', 'project_pnl'] : ['project_pnl'])) {
    throw new ForbiddenError('Project reports require project access');
  }

  if (['project_payments', 'project_receipts', 'project_cash_flow', 'project_cash_summary', 'asset_disposal_journals'].includes(variant)
    && !hasAny(['bank_accounts', 'bank_reports'])) {
    throw new ForbiddenError('Banking reports require bank access');
  }
}
