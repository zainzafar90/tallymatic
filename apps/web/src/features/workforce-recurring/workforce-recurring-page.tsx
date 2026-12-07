import { useState } from 'react';
import { Briefcase, Pause, Play, Plus, Repeat } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { TableContainer } from '../../components/ui/table-container';
import { RecurringDrawer } from './recurring-drawer';
import { SalespersonsTable } from './salespersons-table';
import { WorkforceDrawer, type WorkforceDrawerKind } from './workforce-drawer';
import { useRecurringOverview, useWorkforceOverview, useWorkforceRecurringMutations } from './workforce-recurring.queries';

const TPL_TYPE_LABELS: Record<string, string> = { EP: 'Expense', ER: 'Receipt', SI: 'Invoice', JN: 'Journal' };

export function WorkforceRecurringPage() {
  const [wfKind, setWfKind] = useState<WorkforceDrawerKind | null>(null);
  const [recurOpen, setRecurOpen] = useState(false);
  const wfQuery = useWorkforceOverview();
  const recQuery = useRecurringOverview();
  const { payCommission, runDue, updateTemplateStatus, executeTemplate } = useWorkforceRecurringMutations();

  if ((wfQuery.isPending && !wfQuery.data) || (recQuery.isPending && !recQuery.data)) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading sales team and recurring schedules...</div>;
  }

  if (wfQuery.isError || recQuery.isError || !wfQuery.data || !recQuery.data) {
    return <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">Failed to load Sales Team &amp; Recurring Transactions.</div>;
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

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Sales Team, Commissions & Recurring Entries"
        subtitle="Track salesperson targets, commission payouts, and automated recurring bills, expenses, and journals."
        badge={
          <Badge color={rec.missedCount > 0 ? 'amber' : 'emerald'}>
            <Repeat className="size-3.5" /> {rec.missedCount} Due / Missed
          </Badge>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setWfKind('employee')}><Plus className="size-4" /> Salesperson</Button>
            <Button size="sm" variant="outline" onClick={() => setWfKind('target')}><Briefcase className="size-4" /> Set Target</Button>
            <Button size="sm" variant="outline" onClick={() => setWfKind('accrue')}>Accrue Commission</Button>
            <Button size="sm" variant="outline" onClick={() => setRecurOpen(true)}><Plus className="size-4" /> Recurring Schedule</Button>
            <Button size="sm" onClick={() => void handleRunDue()} disabled={runDue.isPending}><Play className="size-4" /> Run Due Now</Button>
          </div>
        }
      />

      <SalespersonsTable employees={wf.employees} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-3">
          <h3 className="text-sm font-semibold">Sales Targets &amp; Commissions</h3>
          <TableContainer>
            <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
              <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5">
                <tr>
                  <th className="px-3 py-2 text-start">Salesperson</th>
                  <th className="px-3 py-2 text-end">Target</th>
                  <th className="px-3 py-2 text-end">Actual</th>
                  <th className="px-3 py-2 text-end">Progress</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                {wf.targets.length === 0 ? (
                  <tr><td colSpan={4} className="px-3 py-5 text-center text-zinc-500">No sales targets configured yet.</td></tr>
                ) : (
                  wf.targets.map((t) => (
                    <tr key={t.id}>
                      <td className="px-3 py-2 font-semibold">{t.employeeName}</td>
                      <td className="px-3 py-2 text-end font-mono-num">{formatCurrency(t.revenueTarget)}</td>
                      <td className="px-3 py-2 text-end font-mono-num">{formatCurrency(t.actualRevenue)}</td>
                      <td className="px-3 py-2 text-end font-mono-num font-semibold">{t.attainmentPct}%</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TableContainer>

          {wf.payouts.length > 0 && (
            <TableContainer>
              <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
                <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5">
                  <tr>
                    <th className="px-3 py-2 text-start">Voucher</th>
                    <th className="px-3 py-2 text-start">Salesperson</th>
                    <th className="px-3 py-2 text-end">Commission</th>
                    <th className="px-3 py-2 text-end">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                  {wf.payouts.map((p) => (
                    <tr key={p.id}>
                      <td className="px-3 py-2 font-mono-num">{p.voucherNo}</td>
                      <td className="px-3 py-2">{p.employeeName}</td>
                      <td className="px-3 py-2 text-end font-mono-num font-semibold">{formatCurrency(p.commission)}</td>
                      <td className="px-3 py-2 text-end">
                        {p.status === 'accrued' ? (
                          <Button size="xs" variant="outline" onClick={() => void handlePayCommission(p.id)}>Pay</Button>
                        ) : (
                          <Badge color="emerald">Paid</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableContainer>
          )}
        </div>

        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Recurring Schedules ({rec.templates.length})</h3>
          <TableContainer>
            <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
              <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5">
                <tr>
                  <th className="px-3 py-2 text-start">Schedule</th>
                  <th className="px-3 py-2 text-start">Next Run</th>
                  <th className="px-3 py-2 text-start">Status</th>
                  <th className="px-3 py-2 text-end">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                {rec.templates.length === 0 ? (
                  <tr><td colSpan={4} className="px-3 py-5 text-center text-zinc-500">No recurring schedules created yet.</td></tr>
                ) : (
                  rec.templates.map((tpl) => (
                    <tr key={tpl.id}>
                      <td className="px-3 py-2">
                        <p className="font-semibold text-zinc-900 dark:text-white">{tpl.name}</p>
                        <p className="text-[11px] capitalize text-zinc-500">{TPL_TYPE_LABELS[tpl.templateType] ?? tpl.templateType} · {tpl.pattern}</p>
                      </td>
                      <td className="px-3 py-2 font-mono-num">{tpl.nextRunDate ?? '—'}</td>
                      <td className="px-3 py-2"><Badge color={tpl.status === 'active' ? 'emerald' : 'zinc'}>{tpl.status}</Badge></td>
                      <td className="px-3 py-2 text-end">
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
        </div>
      </div>

      <WorkforceDrawer kind={wfKind} data={wf} onClose={() => setWfKind(null)} />
      <RecurringDrawer isOpen={recurOpen} data={rec} onClose={() => setRecurOpen(false)} />
    </div>
  );
}
