import { formatCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { TableContainer } from '../../components/ui/table-container';
import type { WorkforceOverviewDto } from './workforce-recurring.api';

export interface WorkforceTargetsPanelProps {
  targets: WorkforceOverviewDto['targets'];
  payouts: WorkforceOverviewDto['payouts'];
  onPayCommission: (id: string) => void;
}

export function WorkforceTargetsPanel({ targets, payouts, onPayCommission }: WorkforceTargetsPanelProps) {
  return (
    <div className="space-y-4">
      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
          <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5">
            <tr>
              <th className="px-4 py-2.5 text-start">Employee</th>
              <th className="px-4 py-2.5 text-end">Target</th>
              <th className="px-4 py-2.5 text-end">Actual</th>
              <th className="px-4 py-2.5 text-end">Progress</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {targets.length === 0 ? (
              <tr><td colSpan={4} className="px-4 py-6 text-center text-zinc-500">No sales targets configured yet.</td></tr>
            ) : (
              targets.map((tgt) => (
                <tr key={tgt.id}>
                  <td className="px-4 py-2.5 font-semibold">{tgt.employeeName}</td>
                  <td className="px-4 py-2.5 text-end font-mono-num">{formatCurrency(tgt.revenueTarget)}</td>
                  <td className="px-4 py-2.5 text-end font-mono-num">{formatCurrency(tgt.actualRevenue)}</td>
                  <td className="px-4 py-2.5 text-end font-mono-num font-semibold">{tgt.attainmentPct}%</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableContainer>

      {payouts.length > 0 && (
        <TableContainer>
          <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
            <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5">
              <tr>
                <th className="px-4 py-2.5 text-start">Voucher</th>
                <th className="px-4 py-2.5 text-start">Employee</th>
                <th className="px-4 py-2.5 text-end">Commission</th>
                <th className="px-4 py-2.5 text-end">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {payouts.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-2.5 font-mono-num">{p.voucherNo}</td>
                  <td className="px-4 py-2.5">{p.employeeName}</td>
                  <td className="px-4 py-2.5 text-end font-mono-num font-semibold">{formatCurrency(p.commission)}</td>
                  <td className="px-4 py-2.5 text-end">
                    {p.status === 'accrued' ? (
                      <Button size="xs" variant="outline" onClick={() => onPayCommission(p.id)}>Pay</Button>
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
  );
}
