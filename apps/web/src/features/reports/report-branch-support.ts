import { resolveReportVariant } from '@tallymatic/shared';

const BRANCH_ENGINES = new Set(['financial_statements', 'ledger_activity']);

export function reportSupportsBranch(engineId: string, presetName: string): boolean {
  return BRANCH_ENGINES.has(engineId) && resolveReportVariant(engineId, presetName) !== 'balance_sheet';
}
