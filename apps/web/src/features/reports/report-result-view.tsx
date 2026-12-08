import { useMemo } from 'react';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { createReportTranslator } from '@tallymatic/shared';
import { Badge } from '../../components/ui/badge';
import { useReportLabels } from './report-labels';
import type { ReportRunResult } from './reports.types';

type ReportsKey = ParseKeys<'reports'>;

export function ReportResultView({ result }: { result: ReportRunResult }) {
  const { t } = useTranslation('reports');
  const labels = useReportLabels();
  const rt = useMemo(() => createReportTranslator((key, defaultValue, params) => t(key as ReportsKey, { defaultValue, ...params })), [t]);
  const cell = rt.cellFor(result);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-zinc-950 dark:text-white">{rt.title(result)}</p>
          <p className="text-xs text-zinc-500">{labels.presetLabel(result.engineId, result.presetName)} · {t('result.rows', { count: result.rows.length })}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(result.totals).map(([k, v]) => (
            <Badge key={k} color="zinc" className="font-mono-num">{rt.total(k)}: {typeof v === 'number' ? <bdi dir="ltr">{rt.totalValue(k, v)}</bdi> : rt.totalValue(k, v)}</Badge>
          ))}
        </div>
      </div>

      {result.rows.length === 0 ? (
        <div className="rounded-lg border border-zinc-950/10 bg-zinc-50 p-4 text-xs text-zinc-600 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-300">
          <p className="font-semibold">
            {result.emptyReason === 'missing_prerequisite' ? t('result.setupNeeded') : t('result.noRecords')}
          </p>
          {rt.hint(result) && <p className="mt-1">{rt.hint(result)}</p>}
        </div>
      ) : (
        <div className="max-h-80 overflow-auto rounded-lg border border-zinc-950/10 dark:border-white/10">
          <table className="w-full text-start text-xs">
            <thead className="sticky top-0 bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              <tr>
                {result.columns.map((c) => (
                  <th key={c.key} className="whitespace-nowrap px-3 py-2 text-start font-semibold">{rt.column(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {result.rows.slice(0, 100).map((row, idx) => (
                <tr key={idx} className="hover:bg-zinc-50 dark:hover:bg-white/[3%]">
                  {result.columns.map((c) => (
                    <td key={c.key} className={`whitespace-nowrap px-3 py-1.5 ${c.type === 'number' ? 'font-mono-num text-end' : ''}`}>
                      {c.type === 'number' ? <bdi dir="ltr">{cell(c.key, row) ?? '-'}</bdi> : cell(c.key, row) ?? '-'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
