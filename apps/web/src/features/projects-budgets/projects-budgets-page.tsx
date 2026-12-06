import { useState } from 'react';
import { FolderKanban, Plus } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { TableContainer } from '../../components/ui/table-container';
import { ProjectBudgetDrawer, type ProjectBudgetDrawerKind } from './project-budget-drawer';
import { useProjectsBudgetsOverview } from './projects-budgets.queries';

export function ProjectsBudgetsPage() {
  const [drawerKind, setDrawerKind] = useState<ProjectBudgetDrawerKind | null>(null);
  const query = useProjectsBudgetsOverview();

  if (query.isPending && !query.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading Projects & Budgets...</div>;
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        Failed to load Projects & Budgets.
      </div>
    );
  }

  const data = query.data;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Projects & Fiscal Budgets"
        subtitle={`Live project P&L tagging and budget vs actual variance (${data.currentFiscalYear})`}
        badge={
          <Badge color="emerald">
            <FolderKanban className="size-3.5" /> {data.projects.length} Projects · {data.budgets.length} Budgets
          </Badge>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setDrawerKind('project')}>
              <Plus className="size-4" /> New Project
            </Button>
            <Button size="sm" onClick={() => setDrawerKind('budget')}>
              <Plus className="size-4" /> New Budget
            </Button>
          </div>
        }
      />

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Project Profitability & Budget Utilization</h3>
        <TableContainer>
          <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
            <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5">
              <tr>
                <th className="px-4 py-2.5 text-start">Project</th>
                <th className="px-4 py-2.5 text-end">Budget</th>
                <th className="px-4 py-2.5 text-end">Revenue</th>
                <th className="px-4 py-2.5 text-end">Expenses</th>
                <th className="px-4 py-2.5 text-end">Net P&L</th>
                <th className="px-4 py-2.5 text-end">Used %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {data.projects.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-5 text-center text-zinc-500">
                    No tracked projects created yet.
                  </td>
                </tr>
              ) : (
                data.projects.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold">{p.name}</div>
                      <div className="font-mono-num text-[11px] text-zinc-500">{p.code}</div>
                    </td>
                    <td className="px-4 py-2.5 text-end font-mono-num">{formatCurrency(p.budget)}</td>
                    <td className="px-4 py-2.5 text-end font-mono-num">{formatCurrency(p.revenue)}</td>
                    <td className="px-4 py-2.5 text-end font-mono-num">{formatCurrency(p.costOfSales + p.operatingExpenses)}</td>
                    <td className="px-4 py-2.5 text-end font-mono-num font-semibold">{formatCurrency(p.netProfit)}</td>
                    <td className="px-4 py-2.5 text-end font-mono-num">{p.budgetUsedPct.toFixed(1)}%</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableContainer>
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Fiscal Budget vs Actual Variance</h3>
        {data.budgets.length === 0 ? (
          <div className="rounded-xl border border-zinc-950/10 p-6 text-center text-xs text-zinc-500 dark:border-white/10">
            No fiscal budgets configured yet.
          </div>
        ) : (
          data.budgets.map((b) => (
            <div key={b.id} className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold">{b.name} ({b.fiscalYear})</span>
                <span className="font-mono-num text-zinc-500">{b.startDate} → {b.endDate}</span>
              </div>
              <TableContainer>
                <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
                  <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5">
                    <tr>
                      <th className="px-4 py-2 text-start">Account</th>
                      <th className="px-4 py-2 text-end">Budget</th>
                      <th className="px-4 py-2 text-end">Actual</th>
                      <th className="px-4 py-2 text-end">Variance</th>
                      <th className="px-4 py-2 text-end">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                    {b.rows.map((r) => (
                      <tr key={r.accountCode}>
                        <td className="px-4 py-2 font-mono-num">{r.accountCode} · {r.accountName}</td>
                        <td className="px-4 py-2 text-end font-mono-num">{formatCurrency(r.budget)}</td>
                        <td className="px-4 py-2 text-end font-mono-num">{formatCurrency(r.actual)}</td>
                        <td className="px-4 py-2 text-end font-mono-num font-semibold">{formatCurrency(r.variance)}</td>
                        <td className="px-4 py-2 text-end">
                          <Badge color={r.favorable ? 'emerald' : 'rose'}>{r.favorable ? 'Favorable' : 'Over/Short'}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableContainer>
            </div>
          ))
        )}
      </div>

      <ProjectBudgetDrawer kind={drawerKind} data={data} onClose={() => setDrawerKind(null)} />
    </div>
  );
}
