import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { REPORT_ENGINES } from '@tezaccount/shared';
import type { ReportEngineItem } from './reports.types';

type ReportsKey = ParseKeys<'reports'>;

const VARIANT_BY_PRESET = new Map<string, string>(
  REPORT_ENGINES.flatMap((engine) => engine.presets.map((preset) => [`${engine.id}:${preset.label}`, preset.variant] as const))
);

export interface ReportLabels {
  engineName: (engine: ReportEngineItem) => string;
  engineDescription: (engine: ReportEngineItem) => string;
  presetLabel: (engineId: string, preset: string) => string;
  categoryLabel: (category: string) => string;
  planLabel: (plan: string) => string;
}

export function useReportLabels(): ReportLabels {
  const { t } = useTranslation('reports');

  return {
    engineName: (engine) => t(`engines.${engine.id}.name` as ReportsKey, { defaultValue: engine.name }),
    engineDescription: (engine) => t(`engines.${engine.id}.description` as ReportsKey, { defaultValue: engine.description }),
    presetLabel: (engineId, preset) => {
      const variant = VARIANT_BY_PRESET.get(`${engineId}:${preset}`);

      return variant ? t(`presets.${variant}` as ReportsKey, { defaultValue: preset }) : preset;
    },
    categoryLabel: (category) => t(`categories.${category}` as ReportsKey, { defaultValue: category.replace(/_/g, ' ') }),
    planLabel: (plan) => t(`plans.${plan}` as ReportsKey, { defaultValue: plan.replace(/_/g, ' ') }),
  };
}
