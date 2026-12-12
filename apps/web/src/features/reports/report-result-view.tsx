import { ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react';
import { useMediaQuery } from '../../app/use-media-query';
import { Button } from '../../components/ui/button';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useMemo, useState } from 'react';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { createReportTranslator, sortReportRows, type ReportSort } from '@tezaccount/shared';
import { Badge } from '../../components/ui/badge';
import { nextSortState, SortableHeader } from '../../components/ui/sortable-header';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { useReportLabels } from './report-labels';
import type { ReportRunResult } from './reports.types';

type ReportsKey = ParseKeys<'reports'>;

const PAGE_SIZE = 50;

interface ResultProps {
  result: ReportRunResult;
  sort?: ReportSort;
  onSort?: (sort: ReportSort) => void;
}

export function ReportResultView({ result, sort, onSort }: ResultProps) {
  const [page, setPage] = useState(0);
  const [position, setPosition] = useState<number>();
  const compact = useMediaQuery('(width < 48rem)');
  const rows = useMemo(() => sortReportRows(result.rows, sort), [result.rows, sort]);
  const { t } = useTranslation('reports');
  const { t: ui } = useTranslation('ui');
  const labels = useReportLabels();
  const rt = useMemo(() => createReportTranslator((key, defaultValue, params) => t(key as ReportsKey, { defaultValue, ...params })), [t]);
  const cell = rt.cellFor(result);
  const selected = position === undefined ? undefined : rows[position];

  function inspect(index: number) {
    setPage(Math.floor(index / PAGE_SIZE));
    setPosition(index);
  }

  function changeSort(key: string) {
    const next = nextSortState(sort?.key ?? '', sort?.direction ?? 'asc', key);

    setPage(0);
    onSort?.({ key, direction: next.sortDir });
  }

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
            <thead className="sticky top-0 z-10 bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              <tr>
                {compact && <th className="sticky start-0 w-12 bg-zinc-100 dark:bg-zinc-800" scope="col">#</th>}
                {result.columns.map((c) => (
                  <SortableHeader
                    key={c.key} sortKey={c.key} label={rt.column(c)} onSort={changeSort}
                    className="whitespace-nowrap px-3 py-2 font-semibold" align={c.type === 'number' ? 'end' : 'start'}
                    activeSortBy={sort?.key} activeSortDir={sort?.direction}
                  />
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((row, idx) => (
                <tr key={idx} className={typeof row.groupTotal === 'number' ? 'bg-emerald-50 font-medium dark:bg-emerald-500/10' : 'hover:bg-zinc-50 dark:hover:bg-white/[3%]'}>
                  {compact && (
                    <td className="sticky start-0 w-12 bg-white shadow-sm dark:bg-zinc-900">
                      <button
                        type="button" aria-label={t('result.openRow', { number: page * PAGE_SIZE + idx + 1 })}
                        className="flex size-12 items-center justify-center rounded-md text-emerald-700 focus-visible:ring-2 dark:text-emerald-400"
                        onClick={() => inspect(page * PAGE_SIZE + idx)}
                      >
                        <Maximize2 className="size-4" />
                      </button>
                    </td>
                  )}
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
      {selected && position !== undefined && (
        <SheetDialog
          isOpen size="md" layout="page" title={rt.title(result)} onClose={() => setPosition(undefined)}
          subtitle={t('result.rowNumber', { number: position + 1, total: rows.length })}
        >
          <dl className="min-h-0 flex-1 divide-y divide-zinc-200 overflow-y-auto dark:divide-zinc-700">
            {result.columns.map(column => (
              <div key={column.key} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-base">
                <dt className="text-zinc-600 dark:text-zinc-400">{rt.column(column)}</dt>
                <dd className="min-w-0 font-medium wrap-anywhere text-zinc-950 dark:text-white">
                  <bdi dir={column.type === 'number' ? 'ltr' : 'auto'}>{cell(column.key, selected) ?? '—'}</bdi>
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 grid shrink-0 grid-cols-2 gap-3">
            <Button variant="outline" className="min-h-12" disabled={position === 0} onClick={() => inspect(position - 1)}>
              <ChevronLeft className="size-4 rtl:rotate-180" /> {ui('pagination.previous')}
            </Button>
            <Button variant="outline" className="min-h-12" disabled={position === rows.length - 1} onClick={() => inspect(position + 1)}>
              {ui('pagination.next')} <ChevronRight className="size-4 rtl:rotate-180" />
            </Button>
          </div>
        </SheetDialog>
      )}
      <PaginationBar page={page} pageSize={PAGE_SIZE} total={rows.length} onPageChange={setPage} />
    </div>
  );
}
