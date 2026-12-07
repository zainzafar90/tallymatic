import { useState } from 'react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { TableContainer } from '../../components/ui/table-container';
import { useBankingMutations } from './banking.queries';
import type { PdcDto } from './banking.types';

const PDC_BADGE_COLORS: Record<string, 'zinc' | 'amber' | 'emerald' | 'rose'> = {
  received: 'zinc',
  presented: 'amber',
  cleared: 'emerald',
  returned: 'rose',
  stopped: 'rose',
  void: 'zinc',
};

export interface BankingPdcPanelProps {
  pdcs: PdcDto[];
  today: string;
  currencyPrefix: string;
}

export function BankingPdcPanel({ pdcs, today, currencyPrefix }: BankingPdcPanelProps) {
  const [filter, setFilter] = useState<'all' | 'PDCR' | 'PDCP'>('all');
  const { transitionPdc } = useBankingMutations();

  const filtered = filter === 'all' ? pdcs : pdcs.filter((p) => p.direction === filter);

  async function handleAction(pdcId: string, event: 'PRESENT' | 'CLEAR' | 'BOUNCE' | 'STOP' | 'VOID') {
    try {
      const res = await transitionPdc.mutateAsync({
        pdcId,
        payload: { event, actionDate: today, allocationMode: 'pro_rata' },
      });

      toast.success(
        res.pdc.settlementVoucherNo
          ? `Cheque cleared and posted (${res.pdc.settlementVoucherNo})`
          : `Cheque marked as ${res.pdc.status}`
      );
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {([
          { id: 'all', label: `All Cheques (${pdcs.length})` },
          { id: 'PDCR', label: 'Received from Customers' },
          { id: 'PDCP', label: 'Issued to Suppliers' },
        ] as const).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={
              filter === tab.id
                ? 'cursor-pointer rounded-lg bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-zinc-950'
                : 'cursor-pointer rounded-lg border border-zinc-950/10 bg-white px-3 py-1.5 text-xs font-medium text-zinc-600 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-300'
            }
          >
            {tab.label}
          </button>
        ))}
      </div>

      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
          <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-3 text-start">Type &amp; Cheque #</th>
              <th className="px-4 py-3 text-start">Party</th>
              <th className="px-4 py-3 text-start">Deposit Date</th>
              <th className="px-4 py-3 text-end">Amount</th>
              <th className="px-4 py-3 text-start">Status</th>
              <th className="px-4 py-3 text-end">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-zinc-500">
                  No post-dated cheques yet. Click &quot;Add Cheque&quot; to track upcoming customer or supplier cheques.
                </td>
              </tr>
            ) : (
              filtered.map((pdc) => (
                <tr key={pdc.id}>
                  <td className="px-4 py-3 text-xs font-semibold text-zinc-950 dark:text-white">
                    <Badge color={pdc.direction === 'PDCR' ? 'emerald' : 'amber'} className="me-1.5">
                      {pdc.direction === 'PDCR' ? 'Received' : 'Issued'}
                    </Badge>
                    <span className="font-mono-num">{pdc.chequeNumber}</span>
                  </td>
                  <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">{pdc.partyName}</td>
                  <td className="px-4 py-3 font-mono-num text-xs text-zinc-500">{pdc.depositDate}</td>
                  <td className="px-4 py-3 text-end font-mono-num font-semibold">
                    {formatCurrency(pdc.amount, currencyPrefix)}
                  </td>
                  <td className="px-4 py-3">
                    <Badge color={PDC_BADGE_COLORS[pdc.status] ?? 'zinc'}>{pdc.status}</Badge>
                  </td>
                  <td className="px-4 py-3 text-end">
                    <div className="inline-flex flex-wrap items-center justify-end gap-1">
                      {(pdc.status === 'received' || pdc.status === 'returned') && (
                        <>
                          <Button size="xs" variant="outline" disabled={transitionPdc.isPending} onClick={() => void handleAction(pdc.id, 'PRESENT')}>
                            Present
                          </Button>
                          <Button size="xs" variant="ghost" disabled={transitionPdc.isPending} onClick={() => void handleAction(pdc.id, 'STOP')}>
                            Stop
                          </Button>
                          <Button size="xs" variant="ghost" disabled={transitionPdc.isPending} onClick={() => void handleAction(pdc.id, 'VOID')}>
                            Void
                          </Button>
                        </>
                      )}
                      {pdc.status === 'presented' && (
                        <>
                          <Button size="xs" disabled={transitionPdc.isPending} onClick={() => void handleAction(pdc.id, 'CLEAR')}>
                            Clear &amp; Post
                          </Button>
                          <Button size="xs" variant="outline" disabled={transitionPdc.isPending} onClick={() => void handleAction(pdc.id, 'BOUNCE')}>
                            Bounce
                          </Button>
                          <Button size="xs" variant="ghost" disabled={transitionPdc.isPending} onClick={() => void handleAction(pdc.id, 'STOP')}>
                            Stop
                          </Button>
                        </>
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
  );
}
