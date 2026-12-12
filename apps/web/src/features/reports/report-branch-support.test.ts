import { describe, expect, it } from 'vitest';
import { reportSupportsBranch } from './report-branch-support';

describe('reportSupportsBranch', () => {
  it('allows profit and loss, trial balance and ledger activity but not balance sheet', () => {
    expect(reportSupportsBranch('financial_statements', 'Profit & Loss Account')).toBe(true);
    expect(reportSupportsBranch('financial_statements', 'Trial Balance')).toBe(true);
    expect(reportSupportsBranch('ledger_activity', 'Day Book')).toBe(true);
    expect(reportSupportsBranch('financial_statements', 'Balance Sheet')).toBe(false);
    expect(reportSupportsBranch('projects_accounting', 'project_listing')).toBe(false);
    expect(reportSupportsBranch('projects_accounting', 'project_cash_flow')).toBe(true);
    expect(reportSupportsBranch('manufacturing_costing', 'assembly_nominals')).toBe(true);
    expect(reportSupportsBranch('fixed_assets', 'asset_depreciation')).toBe(true);
    expect(reportSupportsBranch('tax_compliance', 'gst_summary')).toBe(true);
    expect(reportSupportsBranch('tax_compliance', 'adt_annual')).toBe(true);
    expect(reportSupportsBranch('tax_compliance', 'fed_rates')).toBe(false);
    expect(reportSupportsBranch('tax_compliance', 'iris_h1')).toBe(false);
    expect(reportSupportsBranch('tax_compliance', 'iris_j')).toBe(false);
    expect(reportSupportsBranch('wht_compliance', 'wht_rates')).toBe(false);
    expect(reportSupportsBranch('wht_compliance', 'wht_bills_date')).toBe(true);
    expect(reportSupportsBranch('sales_register', 'Summary')).toBe(false);
  });
});
