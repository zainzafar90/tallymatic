import { useEffect, useState } from 'react';
import { Briefcase, Pause, Play, Plus, Repeat } from 'lucide-react';
import { toast } from 'sonner';
import { ActionMenu } from '../../components/ui/action-menu';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { TableContainer } from '../../components/ui/table-container';
import { RecurringDrawer } from './recurring-drawer';
import { SalespersonsTable } from './salespersons-table';
import { WorkforceDrawer, type WorkforceDrawerKind } from './workforce-drawer';
import { useRecurringOverview, useWorkforceOverview, useWorkforceRecurringMutations } from './workforce-recurring.queries';
import { WorkforceTargetsPanel } from './workforce-targets-panel';

export type WorkforceTab = 'employees' | 'targets' | 'recurring';

export interface WorkforceRecurringPageProps {
  initialTab?: WorkforceTab;
  actionSeq?: number;
}

const TPL_TYPE_LABELS: Record<string, string> = { EP: 'Expense', ER: 'Receipt', SI: 'Invoice', JN: 'Journal' };
const TAB_TITLES: Record<WorkforceTab, string> = {
  employees: 'Employees',
  targets: 'Sales Targets & Commissions',
  recurring: 'Recurring Entries',
};
const PRIMARY_LABELS: Record<WorkforceTab, string> = {
  employees: 'Add Employee',
  targets: 'Set Target',
  recurring: 'New Schedule',
};

export function WorkforceRecurringPage({ initialTab = 'employees', actionSeq }: WorkforceRecurringPageProps) {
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
    return <div className="py-10 text-center text-sm text-zinc-500">Loading workforce...</div>;
  }

  if (wfQuery.isError || recQuery.isError || !wfQuery.data || !recQuery.data) {
    return <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">Failed to load Workforce &amp; Recurring Transactions.</div>;
  }

  const wf = wfQuery.data;
  const rec = recQuery.data;

  async function handleRunDue() {
    try {
      const res = await runDue.mutateAsync({ asOfDate: rec.today });

      toast.success(`Posted ${res.executedCount} due recurring transaction(s)`);
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  async function handlePayCommission(id: string) {
    try {
      const res = await payCommission.mutateAsync({ id, body: { paidDate: wf.today } });

      toast.success(`Paid commission ${res.payout.voucherNo}`);
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  async function handleToggleTemplate(id: string, currentStatus: string) {
    const next = currentStatus === 'active' ? 'paused' : 'active';

    try {
      await updateTemplateStatus.mutateAsync({ id, status: next });
      toast.success(next === 'paused' ? 'Schedule paused' : 'Schedule resumed');
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  async function handleExecuteOne(id: string, nextRunDate: string | null) {
    try {
      const res = await executeTemplate.mutateAsync({ id, scheduledDate: nextRunDate ?? rec.today });

      toast.success(`Posted recurring entry ${res.execution.voucherNo}`);
    } catch (error) {
      toast.error((error as Error).message);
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
          <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-white">{TAB_TITLES[tab]}</h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            {wf.employees.length} employee(s) · {wf.targets.length} target(s) · {rec.missedCount} due schedule(s)
          </p>
        </div>

        <div className="flex items-center gap-2">
          <ActionMenu
            label="More"
            items={[
              { label: 'Add Employee', icon: <Plus className="size-3.5 text-zinc-400" />, onClick: () => setWfKind('employee') },
              { label: 'Set Sales Target', icon: <Briefcase className="size-3.5 text-zinc-400" />, onClick: () => setWfKind('target') },
              { label: 'Accrue Commission', icon: <Briefcase className="size-3.5 text-zinc-400" />, onClick: () => setWfKind('accrue') },
              { label: 'New Recurring Schedule', icon: <Repeat className="size-3.5 text-zinc-400" />, onClick: () => setRecurOpen(true) },
              { label: 'Run Due Schedules Now', icon: <Play className="size-3.5 text-zinc-400" />, disabled: runDue.isPending, onClick: () => void handleRunDue() },
            ]}
          />
          <Button size="sm" variant="primary" onClick={handlePrimaryAction}>
            <Plus className="size-3.5" /> {PRIMARY_LABELS[tab]}
          </Button>
        </div>
      </div>

      {tab === 'employees' && <SalespersonsTable employees={wf.employees} />}
      {tab === 'targets' && <WorkforceTargetsPanel targets={wf.targets} payouts={wf.payouts} onPayCommission={(id) => void handlePayCommission(id)} />}
      {tab === 'recurring' && (
        <TableContainer>
          <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
            <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5">
              <tr>
                <th className="px-4 py-2.5 text-start">Schedule</th>
                <th className="px-4 py-2.5 text-start">Next Run</th>
                <th className="px-4 py-2.5 text-start">Status</th>
                <th className="px-4 py-2.5 text-end">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {rec.templates.length === 0 ? (
                <tr><td colSpan={4} className="px-4 py-6 text-center text-zinc-500">No recurring schedules created yet.</td></tr>
              ) : (
                rec.templates.map((tpl) => (
                  <tr key={tpl.id}>
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-zinc-900 dark:text-white">{tpl.name}</p>
                      <p className="text-[11px] capitalize text-zinc-500">{TPL_TYPE_LABELS[tpl.templateType] ?? tpl.templateType} · {tpl.pattern}</p>
                    </td>
                    <td className="px-4 py-2.5 font-mono-num">{tpl.nextRunDate ?? '—'}</td>
                    <td className="px-4 py-2.5"><Badge color={tpl.status === 'active' ? 'emerald' : 'zinc'}>{tpl.status}</Badge></td>
                    <td className="px-4 py-2.5 text-end">
                      <div className="inline-flex items-center gap-1">
                        {tpl.status === 'active' && (
                          <Button size="xs" variant="outline" disabled={executeTemplate.isPending} onClick={() => void handleExecuteOne(tpl.id, tpl.nextRunDate)}>
                            <Play className="size-3" /> Run
                          </Button>
                        )}
                        {(tpl.status === 'active' || tpl.status === 'paused') && (
                          <Button size="xs" variant="ghost" disabled={updateTemplateStatus.isPending} onClick={() => void handleToggleTemplate(tpl.id, tpl.status)}>
                            {tpl.status === 'active' ? <Pause className="size-3" /> : <Play className="size-3" />}
                            <span>{tpl.status === 'active' ? 'Pause' : 'Resume'}</span>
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
      )}

      <WorkforceDrawer kind={wfKind} data={wf} onClose={() => setWfKind(null)} />
      <RecurringDrawer isOpen={recurOpen} data={rec} onClose={() => setRecurOpen(false)} />
    </div>
  );
}
