import type { ReportHintCode, ReportTitleParams } from '@tallymatic/shared';

export interface ReportEngineItem {
  id: string;
  name: string;
  category: string;
  presetCount: number;
  planRequired: string;
  supportsCashBasis?: boolean;
  partyScope?: 'customer' | 'supplier' | 'both';
  description: string;
  samplePresets: string[];
  entitled: boolean;
}

export interface ReportsCatalogResponse {
  planCode: string;
  planName?: string;
  enabledAddons?: string[];
  totalEngines: number;
  totalPresets: number;
  engines: ReportEngineItem[];
}

export interface ReportColumn {
  key: string;
  label: string;
  type?: 'string' | 'number';
}

export interface ReportRunResult {
  engineId: string;
  title: string;
  presetName: string;
  basis: 'accrual' | 'cash';
  generatedAt: string;
  emptyReason: 'ok' | 'empty_period' | 'missing_prerequisite';
  nextStepHint?: string;
  hintCode?: ReportHintCode;
  titleParams?: ReportTitleParams;
  columns: ReportColumn[];
  rows: Array<Record<string, string | number | null>>;
  totals: Record<string, string | number>;
}
