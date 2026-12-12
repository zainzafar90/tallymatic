import { Pause, Play } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { TableContainer } from '../../components/ui/table-container';
import type { RecurringOverviewDto } from './workforce-recurring.api';

type WorkforceKey = ParseKeys<'workforce'>;

export const TPL_TYPE_KEYS: Record<string, WorkforceKey> = {
  EP: 'templateTypesShort.EP',
  ER: 'templateTypesShort.ER',
  SI: 'templateTypesShort.SI',
  JN: 'templateTypesShort.JN',
};
export const PATTERN_KEYS: Record<string, WorkforceKey> = {
  daily: 'patterns.daily',
  weekly: 'patterns.weekly',
  monthly: 'patterns.monthly',
  ordinal: 'patterns.ordinal',
  yearly: 'patterns.yearly',
};

export interface RecurringTemplatesTableProps {
  templates: RecurringOverviewDto['templates'];
  today: string;
  runPending: boolean;
  togglePending: boolean;
  onRun?: (id: string) => void;
  onToggle?: (id: string, status: string) => void;
}

export function RecurringTemplatesTable({ templates, today, runPending, togglePending, onRun, onToggle }: RecurringTemplatesTableProps) {
  const { t } = useTranslation(['workforce', 'common']);

  function templateTypeLabel(type: string): string {
    const key = TPL_TYPE_KEYS[type];

    return key ? t(key) : type;
  }

  function patternLabel(pattern: string): string {
    const key = PATTERN_KEYS[pattern];

    return key ? t(key) : pattern;
  }

  function statusLabel(status: string): string {
    if (status === 'active') {
      return t('common:status.active');
    }

    return status === 'paused' ? t('status.paused') : status;
  }

  return (
    <TableContainer>
      <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
        <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5">
          <tr>
            <th className="px-4 py-2.5 text-start">{t('recurringTable.schedule')}</th>
            <th className="px-4 py-2.5 text-start">{t('recurringTable.nextRun')}</th>
            <th className="px-4 py-2.5 text-start">{t('common:fields.status')}</th>
            <th className="px-4 py-2.5 text-end">{t('common:fields.actions')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {templates.length === 0 ? (
            <tr><td colSpan={4} className="px-4 py-6 text-center text-zinc-500">{t('recurringTable.empty')}</td></tr>
          ) : (
            templates.map((tpl) => (
              <tr key={tpl.id}>
                <td className="px-4 py-2.5">
                  <p className="font-semibold text-zinc-900 dark:text-white">{tpl.name}</p>
                  <p className="text-[11px] text-zinc-500">{templateTypeLabel(tpl.templateType)} · {patternLabel(tpl.pattern)}</p>
                </td>
                <td className="px-4 py-2.5 font-mono-num">{tpl.nextRunDate ?? '—'}</td>
                <td className="px-4 py-2.5"><Badge color={tpl.status === 'active' ? 'emerald' : 'zinc'}>{statusLabel(tpl.status)}</Badge></td>
                <td className="px-4 py-2.5 text-end">
                  <div className="inline-flex items-center gap-1">
                    {onRun && tpl.status === 'active' && tpl.nextRunDate && tpl.nextRunDate <= today && (
                      <Button size="xs" variant="outline" disabled={runPending} onClick={() => onRun(tpl.id)}>
                        <Play className="size-3" /> {t('recurringTable.run')}
                      </Button>
                    )}
                    {onToggle && (tpl.status === 'active' || tpl.status === 'paused') && (
                      <Button size="xs" variant="ghost" disabled={togglePending} onClick={() => onToggle(tpl.id, tpl.status)}>
                        {tpl.status === 'active' ? <Pause className="size-3" /> : <Play className="size-3" />}
                        <span>{tpl.status === 'active' ? t('recurringTable.pause') : t('recurringTable.resume')}</span>
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </TableContainer>
  );
}
