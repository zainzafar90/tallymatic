import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { useUrlParam } from '../../app/url-state';
import { Button } from '../../components/ui/button';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { hasSessionPermission } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';
import { RecurringActivity } from './recurring-activity';
import { RecurringTemplatesTable } from './recurring-templates-table';
import type { RecurringOverviewDto } from './workforce-recurring.api';
import { useWorkforceRecurringMutations } from './workforce-recurring.queries';

interface Props {
  data: RecurringOverviewDto;
  refreshing: boolean;
  onRefresh: () => void;
}

type Run = { kind: 'single'; id: string; date: string } | { kind: 'batch'; date: string };

export function RecurringEntries({ data, refreshing, onRefresh }: Props) {
  const { t } = useTranslation(['workforce', 'common']);
  const { data: session } = useSessionQuery();
  const [view, setView] = useUrlParam('recurrence', 'due');
  const running = useRef(false);
  const [target, setTarget] = useState<Run | null>(null);
  const { runDue, updateTemplateStatus, executeTemplate } = useWorkforceRecurringMutations();
  const templates = hasSessionPermission(session, 'recurring_templates', 'view');
  const missed = hasSessionPermission(session, 'missed_recurrence', 'view');
  const run = templates && hasSessionPermission(session, 'recurring_templates', 'add');
  const batch = missed && (run || hasSessionPermission(session, 'missed_recurrence', 'add'));
  const modify = templates && hasSessionPermission(session, 'recurring_templates', 'modify');
  const pending = executeTemplate.isPending || runDue.isPending;
  const showTemplates = templates && (view === 'templates' || !missed);
  const showDue = !showTemplates && view !== 'history';
  const schedule = target?.kind === 'single' && data.templates.find(tpl =>
    tpl.id === target.id && tpl.nextRunDate === target.date && tpl.status === 'active' && target.date <= data.today);
  const available = target?.kind === 'batch' ? batch && target.date === data.today : run && schedule;

  function review(id: string) {
    const template = data.templates.find(tpl => tpl.id === id);

    if (template?.nextRunDate) {
      setTarget({ kind: 'single', id, date: template.nextRunDate });
    }
  }

  async function execute() {
    if (!target || !available || pending || running.current) {
      return;
    }

    running.current = true;

    try {
      if (target.kind === 'batch') {
        const { executedCount, failedCount } = await runDue.mutateAsync({ asOfDate: target.date });
        const result = t('activity.batchResult', { executed: executedCount, failed: failedCount });

        if (failedCount) {
          toast.warning(result);
        } else {
          toast.success(result);
        }
      } else {
        const { execution, replayed } = await executeTemplate.mutateAsync({ id: target.id, scheduledDate: target.date });
        const message = execution.status === 'draft_created' ? t('activity.draftCreated') : t('activity.posted');

        toast.success(`${replayed ? t('activity.already') : message} · ${execution.voucherNo}`);
      }
    } catch (error) {
      toast.error(apiErrorMessage(error));
      onRefresh();
    } finally {
      running.current = false;
      setTarget(null);
    }
  }

  async function toggle(id: string, status: string) {
    const next = status === 'active' ? 'paused' : 'active';

    try {
      await updateTemplateStatus.mutateAsync({ id, status: next });
      toast.success(next === 'paused' ? t('toast.schedulePaused') : t('toast.scheduleResumed'));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {missed && (
          <>
            <Button size="xs" variant={showDue ? 'dark' : 'outline'} aria-pressed={showDue}
              onClick={() => setView('due')}>{t('activity.title')}</Button>
            <Button size="xs" variant={view === 'history' ? 'dark' : 'outline'} aria-pressed={view === 'history'}
              onClick={() => setView('history')}>{t('activity.history')}</Button>
          </>
        )}
        {templates && missed && (
          <Button size="xs" variant={showTemplates ? 'dark' : 'outline'} aria-pressed={showTemplates}
            onClick={() => setView('templates')}>{t('activity.schedules')}</Button>
        )}
        {batch && showDue && data.missedCount > 0 && (
          <Button size="xs" className="sm:ms-auto" disabled={refreshing || pending}
            onClick={() => setTarget({ kind: 'batch', date: data.today })}>{t('menu.runDue')}</Button>
        )}
      </div>
      {showTemplates && (
        <RecurringTemplatesTable templates={data.templates} today={data.today} runPending={pending} togglePending={updateTemplateStatus.isPending}
          onRun={run ? review : undefined} onToggle={modify ? (id, status) => void toggle(id, status) : undefined} />
      )}
      {!showTemplates && missed && (
        <RecurringActivity data={data} history={view === 'history'} refreshing={refreshing} onRefresh={onRefresh} onRun={run ? review : undefined} />
      )}
      <SheetDialog isOpen={Boolean(target)} title={t('activity.confirm')} size="md" onClose={() => !pending && setTarget(null)}>
        <div className="space-y-4 text-sm text-zinc-700 dark:text-zinc-200">
          {schedule && (
            <p className="wrap-anywhere">
              <strong>{schedule.name} · {schedule.nextRunDate}</strong><br />
              {schedule.processAsDraft ? t('activity.draft') : t('activity.post')}
            </p>
          )}
          {target?.kind === 'batch' && <p>{t('activity.batchNote', { date: target.date, limit: data.queueLimit })}</p>}
          {!available && <p>{t('activity.changed')}</p>}
          <div className="flex flex-wrap justify-end gap-3">
            <Button size="sm" disabled={pending} onClick={() => setTarget(null)}>{t('common:actions.cancel')}</Button>
            <Button size="sm" variant="primary" disabled={!available || pending || refreshing}
              onClick={() => void execute()}>{t('activity.proceed')}</Button>
          </div>
        </div>
      </SheetDialog>
    </div>
  );
}
