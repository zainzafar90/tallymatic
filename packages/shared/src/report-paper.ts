import { z } from 'zod';

export const reportPaperSchema = z.enum(['auto', 'a4Portrait', 'a4Landscape', 'a3Landscape']);
export type ReportPaper = z.infer<typeof reportPaperSchema>;

export const REPORT_PRINT_PRESETS = [
  { variant: 'asset_register', key: 'assetRegisterPaper' },
  { variant: 'products_list', key: 'productsListPaper' },
  { variant: 'journal_day_book', key: 'journalDayBookPaper' },
  { variant: 'bank_grouped', key: 'groupedBankPaper' },
  { variant: 'bank_activity', key: 'bankActivityPaper' },
  { variant: 'lc_statement', key: 'lcStatementPaper' },
  { variant: 'adjustment_detail', key: 'adjustmentDetailPaper' },
  { variant: 'assembly_jobs', key: 'assemblyJobsPaper' },
  { variant: 'audit_log', key: 'auditLogPaper' },
] as const;

type PaperKey = typeof REPORT_PRINT_PRESETS[number]['key'];
export type ReportPrintPreferences = Partial<Record<PaperKey, ReportPaper>>;

const optionalPaper = reportPaperSchema.optional();

export const reportPrintPreferences = Object.fromEntries(
  REPORT_PRINT_PRESETS.map(({ key }) => [key, optionalPaper])
) as Record<PaperKey, typeof optionalPaper>;

export function reportPaperKey(variant: string) {
  return REPORT_PRINT_PRESETS.find(preset => preset.variant === variant)?.key;
}
