import type { ReportHintCode, ReportTitleParams, RunReportInput } from '@tezaccount/shared';
import type { SheetColumn } from './ooxml-xlsx.js';

export interface ReportExecutionResult {
  engineId: string;
  title: string;
  presetName: string;
  basis: 'accrual' | 'cash';
  generatedAt: string;
  emptyReason: 'ok' | 'empty_period' | 'missing_prerequisite';
  nextStepHint?: string;
  hintCode?: ReportHintCode;
  titleParams?: ReportTitleParams;
  columns: SheetColumn[];
  rows: Array<Record<string, string | number | null>>;
  totals: Record<string, string | number>;
}

export type ReportRunRequest = RunReportInput & {
  organizationId: string;
};
