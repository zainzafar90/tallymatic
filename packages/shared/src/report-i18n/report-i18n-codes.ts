export const REPORT_HINT_CODES = [
  'ledger_activity',
  'projects_setup',
  'landed_cost_setup',
  'fulfillment_setup',
  'budget_setup',
] as const;

export type ReportHintCode = (typeof REPORT_HINT_CODES)[number];

export type ReportTitleParams = Record<string, string>;
