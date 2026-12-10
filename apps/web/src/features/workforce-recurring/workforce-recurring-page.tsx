import { useEffect, useState } from 'react';
import { Briefcase, Play, Plus, Repeat } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { toast } from 'sonner';
import { ActionMenu } from '../../components/ui/action-menu';
import { Button } from '../../components/ui/button';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { RecurringDrawer } from './recurring-drawer';
import { RecurringTemplatesTable } from './recurring-templates-table';
import { SalespersonsTable } from './salespersons-table';
import { WorkforceTabs } from './workforce-tabs';
import { WorkforceDrawer, type WorkforceDrawerKind } from './workforce-drawer';
import { useRecurringOverview, useWorkforceOverview, useWorkforceRecurringMutations } from './workforce-recurring.queries';
import { WorkforceTargetsPanel } from './workforce-targets-panel';
import { apiErrorMessage } from '../../app/api-error-message';

export type WorkforceTab = 'employees' | 'targets' | 'recurring';

export interface WorkforceRecurringPageProps {
  initialTab?: WorkforceTab;
  actionSeq?: number;
}

type WorkforceKey = ParseKeys<'workforce'>;

const TAB_TITLES: Record<WorkforceTab, WorkforceKey> = {
  employees: 'tabs.employees',
  targets: 'tabs.targets',
  recurring: 'tabs.recurring',
};
const PRIMARY_LABELS: Record<WorkforceTab, WorkforceKey> = {
  employees: 'primary.employees',
  targets: 'primary.targets',
  recurring: 'primary.recurring',
};

export function WorkforceRecurringPage({ initialTab = 'employees', actionSeq }: WorkforceRecurringPageProps) {
  const { t } = useTranslation(['workforce', 'common']);
  const [tab, setTab] = useState<WorkforceTab>(initialTab);
  const [wfKind, setWfKind] = useState<WorkforceDrawerKind | null>(null);
  const [recurOpen, setRecurOpen] = useState(false);
  const wfQuery = useWorkforceOverview();
  const recQuery = useRecurringOverview();
  const { payCommission, runDue, updateTemplateStatus, executeTemplate } = useWorkforceRecurringMutations();

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, actionSeq]);

  if ((wfQuery.isPending && !wfQuery.data) || (recQuery.isPending && !recQuery.data)) {
    return <PageSkeleton variant="table" label={t('loading')} />;
  }

  if (wfQuery.isError || recQuery.isError || !wfQuery.data || !recQuery.data) {
    return <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">{t('loadFailed')}</div>;
  }

  const wf = wfQuery.data;
  const rec = recQuery.data;

  async function handleRunDue() {
    try {
      const res = await runDue.mutateAsync({ asOfDate: rec.today });

      toast.success(t('toast.dueRunPosted', { count: res.executedCount }));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  async function handlePayCommission(id: string) {
    try {
      const res = await payCommission.mutateAsync({ id, body: { paidDate: wf.today } });

      toast.success(t('toast.commissionPaid', { voucherNo: res.payout.voucherNo }));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  async function handleToggleTemplate(id: string, currentStatus: string) {
    const next = currentStatus === 'active' ? 'paused' : 'active';

    try {
      await updateTemplateStatus.mutateAsync({ id, status: next });
      toast.success(next === 'paused' ? t('toast.schedulePaused') : t('toast.scheduleResumed'));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  async function handleExecuteOne(id: string, nextRunDate: string | null) {
    try {
      const res = await executeTemplate.mutateAsync({ id, scheduledDate: nextRunDate ?? rec.today });

      toast.success(t('toast.entryPosted', { voucherNo: res.execution.voucherNo }));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  function handlePrimaryAction() {
    if (tab === 'employees') {
      setWfKind('employee');
    } else if (tab === 'targets') {
      setWfKind('target');
    } else {
      setRecurOpen(true);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-white">{t(TAB_TITLES[tab])}</h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            {t('summary.employees', { count: wf.employees.length })} · {t('summary.targets', { count: wf.targets.length })} · {t('summary.dueSchedules', { count: rec.missedCount })}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <ActionMenu
            label={t('menu.more')}
            items={[
              { label: t('menu.addEmployee'), icon: <Plus className="size-3.5 text-zinc-400" />, onClick: () => setWfKind('employee') },
              { label: t('menu.setTarget'), icon: <Briefcase className="size-3.5 text-zinc-400" />, onClick: () => setWfKind('target') },
              { label: t('menu.accrueCommission'), icon: <Briefcase className="size-3.5 text-zinc-400" />, onClick: () => setWfKind('accrue') },
              { label: t('menu.newSchedule'), icon: <Repeat className="size-3.5 text-zinc-400" />, onClick: () => setRecurOpen(true) },
              { label: t('menu.runDue'), icon: <Play className="size-3.5 text-zinc-400" />, disabled: runDue.isPending, onClick: () => void handleRunDue() },
            ]}
          />
          <Button size="sm" variant="primary" onClick={handlePrimaryAction}>
            <Plus className="size-3.5" /> {t(PRIMARY_LABELS[tab])}
          </Button>
        </div>
      </div>

      <WorkforceTabs
        active={tab}
        labels={{ employees: t('tabNav.employees'), targets: t('tabNav.targets'), recurring: t('tabNav.recurring') }}
        onChange={setTab}
      />

      {tab === 'employees' && <SalespersonsTable employees={wf.employees} />}
      {tab === 'targets' && <WorkforceTargetsPanel targets={wf.targets} payouts={wf.payouts} onPayCommission={(id) => void handlePayCommission(id)} />}
      {tab === 'recurring' && (
        <RecurringTemplatesTable
          templates={rec.templates}
          runPending={executeTemplate.isPending}
          togglePending={updateTemplateStatus.isPending}
          onRun={(id, nextRunDate) => void handleExecuteOne(id, nextRunDate)}
          onToggle={(id, status) => void handleToggleTemplate(id, status)}
        />
      )}

      <WorkforceDrawer kind={wfKind} data={wf} onClose={() => setWfKind(null)} />
      <RecurringDrawer isOpen={recurOpen} data={rec} onClose={() => setRecurOpen(false)} />
    </div>
  );
}
