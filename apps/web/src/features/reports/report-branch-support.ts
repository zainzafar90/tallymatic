import { resolveReportVariant } from '@tezaccount/shared';

const BRANCH_ENGINES = new Set(['financial_statements', 'ledger_activity', 'projects_accounting', 'manufacturing_costing', 'fixed_assets']);

export function reportSupportsBranch(engineId: string, presetName: string): boolean {
  const variant = resolveReportVariant(engineId, presetName);

  if (engineId === 'tax_compliance' || engineId === 'wht_compliance') {
    return !variant.endsWith('_rates') && !['iris_h1', 'iris_j'].includes(variant);
  }

  return BRANCH_ENGINES.has(engineId) && !['balance_sheet', 'periodic_balance_sheet', 'nominal_directory', 'project_listing'].includes(variant);
}
