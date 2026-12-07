import { useState } from 'react';
import { Briefcase, Play, Plus, Repeat } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { TableContainer } from '../../components/ui/table-container';
import { RecurringDrawer } from './recurring-drawer';
import { SalespersonsTable } from './salespersons-table';
import { WorkforceDrawer, type WorkforceDrawerKind } from './workforce-drawer';
import {
  useRecurringOverview,
  useWorkforceOverview,
  useWorkforceRecurringMutations,
} from './workforce-recurring.queries';

export function WorkforceRecurringPage() {
  const [wfKind, setWfKind] = useState<WorkforceDrawerKind | null>(null);
  const [recurOpen, setRecurOpen] = useState(false);
  const wfQuery = useWorkforceOverview();
  const recQuery = useRecurringOverview();
  const { payCommission, runDue } = useWorkforceRecurringMutations();

  if ((wfQuery.isPending && !wfQuery.data) || (recQuery.isPending && !recQuery.data)) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading Workforce & Automation workspace...</div>;
  }

  if (wfQuery.isError || recQuery.isError || !wfQuery.data || !recQuery.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        Failed to load Workforce & Recurring Automation data.
      </div>
    );
  }

  const wf = wfQuery.data;
  const rec = recQuery.data;

  async function handleRunDue() {
    try {
      const res = await runDue.mutateAsync({ asOfDate: rec.today });

      toast.success(`Executed ${res.executedCount} due recurring voucher(s)`);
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

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Workforce Commissions & Recurring Automation"
        subtitle="Salesperson targets attainment, commission accruals/payouts, and pg-boss recurring templates"
        badge={
          <Badge color={rec.missedCount > 0 ? 'amber' : 'emerald'}>
            <Repeat className="size-3.5" /> {rec.missedCount} Due / Missed Runs
          </Badge>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setWfKind('employee')}>
              <Plus className="size-4" /> Salesperson
            </Button>
            <Button size="sm" variant="outline" onClick={() => setWfKind('target')}>
              <Briefcase className="size-4" /> Set Target
            </Button>
            <Button size="sm" variant="outline" onClick={() => setWfKind('accrue')}>
              Accrue Commission
            </Button>
            <Button size="sm" variant="outline" onClick={() => setRecurOpen(true)}>
              <Plus className="size-4" /> Recurring Template
            </Button>
            <Button size="sm" onClick={() => void handleRunDue()} disabled={runDue.isPending}>
              <Play className="size-4" /> Run Due Now
            </Button>
          </div>
        }
      />

      <SalespersonsTable employees={wf.employees} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Sales Targets & Commissions</h3>
          <TableContainer>
            <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
              <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5">
                <tr>
                  <th className="px-3 py-2 text-start">Salesperson</th>
                  <th className="px-3 py-2 text-end">Target</th>
                  <th className="px-3 py-2 text-end">Actual</th>
                  <th className="px-3 py-2 text-end">Attainment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                {wf.targets.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-5 text-center text-zinc-500">
                      No sales targets configured yet.
                    </td>
                  </tr>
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
                          <Button size="sm" variant="outline" onClick={() => void handlePayCommission(p.id)}>
                            Pay
                          </Button>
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
          <h3 className="text-sm font-semibold">Recurring Templates & Missed Queue</h3>
          <TableContainer>
            <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
              <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5">
                <tr>
                  <th className="px-3 py-2 text-start">Template</th>
                  <th className="px-3 py-2 text-start">Pattern</th>
                  <th className="px-3 py-2 text-start">Next Run</th>
                  <th className="px-3 py-2 text-end">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                {rec.templates.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-5 text-center text-zinc-500">
                      No recurring templates scheduled yet.
                    </td>
                  </tr>
                ) : (
                  rec.templates.map((tpl) => (
                    <tr key={tpl.id}>
                      <td className="px-3 py-2 font-semibold">
                        {tpl.name} <span className="font-mono-num text-[11px] text-zinc-500">({tpl.templateType})</span>
                      </td>
                      <td className="px-3 py-2 capitalize">{tpl.pattern}</td>
                      <td className="px-3 py-2 font-mono-num">{tpl.nextRunDate ?? '—'}</td>
                      <td className="px-3 py-2 text-end">
                        <Badge color={tpl.status === 'active' ? 'emerald' : 'zinc'}>{tpl.status}</Badge>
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
