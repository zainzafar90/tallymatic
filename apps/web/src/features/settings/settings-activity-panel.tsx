import { useState } from 'react';
import { useUrlParam } from '../../app/url-state';
import { History } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatKarachiTimestamp } from '../../app/format-date';
import { usePageParam } from '../../app/use-page-param';
import { Badge } from '../../components/ui/badge';
import { Input } from '../../components/ui/input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { AuditFilters, useAuditLabels } from '../governance/audit-filters';
import { ReportDateRange } from '../reports/report-date-range';
import { TableContainer } from '../../components/ui/table-container';
import { useAuditLogs } from '../governance/governance.queries';

const AUDIT_PAGE_SIZE = 50;

export function SettingsActivityPanel() {
  const { t } = useTranslation(['settings', 'reports']);
  const labels = useAuditLabels();
  const [auditUserId, setUserRaw] = useUrlParam('auser', '');
  const [entityType, setEntityTypeRaw] = useUrlParam('aentity', '');
  const [eventType, setEventTypeRaw] = useUrlParam('aevent', '');
  const [fromDate, setFromDateRaw] = useUrlParam('afrom', '');
  const [toDate, setToDateRaw] = useUrlParam('ato', '');
  const [page, setPage] = usePageParam('apage');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  function withPageReset(setter: (next: string) => void) {
    return (next: string) => {
      setter(next);
      setPage(0);
    };
  }

  const setUser = withPageReset(setUserRaw);
  const setEntityType = withPageReset(setEntityTypeRaw);
  const setEventType = withPageReset(setEventTypeRaw);
  const setFromDate = withPageReset(setFromDateRaw);
  const setToDate = withPageReset(setToDateRaw);
  const query = useAuditLogs({
    limit: AUDIT_PAGE_SIZE,
    offset: page * AUDIT_PAGE_SIZE,
    entityType: entityType || undefined,
    auditUserId: auditUserId || undefined,
    eventType: eventType || undefined,
    fromDate: fromDate || undefined,
    toDate: toDate || undefined,
  });

  const rows = query.data?.rows ?? [];
  const invalidDate = fromDate && toDate && fromDate > toDate;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="mb-3 flex items-center gap-2">
          <History className="size-4 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('activity.title')}</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {t('activity.subtitle')}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <ReportDateRange fromDate={fromDate || undefined} toDate={toDate || undefined} comparative={false} onChange={range => {
            setFromDate(range.fromDate ?? '');
            setToDate(range.toDate ?? '');
          }} />
          <Input id="audit-from" type="date" label={t('activity.fromDate')} value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          <Input id="audit-to" type="date" label={t('activity.toDate')} value={toDate} onChange={(e) => setToDate(e.target.value)} />
          <AuditFilters values={{ auditEntityType: entityType, auditType: eventType, auditUserId }} onChange={patch => {
            if (patch.auditEntityType !== undefined) {
              setEntityType(patch.auditEntityType);
            }

            if (patch.auditType !== undefined) {
              setEventType(patch.auditType);
            }

            if (patch.auditUserId !== undefined) {
              setUser(patch.auditUserId);
            }
          }} />
        </div>
      </div>

      {invalidDate && <p role="alert" className="text-sm text-rose-600">{t('reports:runner.invalidDate')}</p>}
      {!invalidDate && (query.isError ? (
        <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-200">
          {t('activity.restricted')}
        </div>
      ) : (
        <TableContainer>
          <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
            <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-2.5 text-start">{t('activity.columns.dateTime')}</th>
                <th className="px-4 py-2.5 text-start">{t('activity.columns.user')}</th>
                <th className="px-4 py-2.5 text-start">{t('activity.columns.action')}</th>
                <th className="px-4 py-2.5 text-start">{t('activity.columns.record')}</th>
                <th className="px-4 py-2.5 text-end">{t('activity.columns.details')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-zinc-500">
                    {query.isPending ? t('activity.loading') : t('activity.empty')}
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const isOpen = expandedId === row.id;

                  return (
                    <tr key={row.id} className="align-top hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%]">
                      <td dir="ltr" className="px-4 py-2.5 text-start font-mono-num text-zinc-500">
                        {formatKarachiTimestamp(row.createdAt)}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-zinc-900 dark:text-white">{row.actorName}</td>
                      <td className="px-4 py-2.5">
                        <Badge color="zinc">{labels.event(row.eventType)}</Badge>
                      </td>
                      <td className="px-4 py-2.5 text-zinc-700 dark:text-zinc-300">
                        {labels.entity(row.entityType)}
                        {isOpen && row.diffJson && (
                          <pre className="mt-2 max-w-md overflow-x-auto rounded-lg bg-zinc-100 p-2 font-mono-num text-[11px] text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                            {JSON.stringify(row.diffJson, null, 2)}
                          </pre>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-end">
                        {row.diffJson && (
                          <button
                            type="button"
                            onClick={() => setExpandedId(isOpen ? null : row.id)}
                            className="cursor-pointer text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-400"
                          >
                            {isOpen ? t('activity.hide') : t('activity.view')}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableContainer>
      ))}

      <PaginationBar page={page} pageSize={AUDIT_PAGE_SIZE} total={query.data?.total ?? 0} onPageChange={setPage} />
    </div>
  );
}
