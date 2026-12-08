import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { ParseKeys } from 'i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { TableContainer } from '../../components/ui/table-container';
import { useBankingMutations } from './banking.queries';
import type { PdcDto } from './banking.types';
import { apiErrorMessage } from '../../app/api-error-message';

const PDC_BADGE_COLORS: Record<string, 'zinc' | 'amber' | 'emerald' | 'rose'> = {
  received: 'zinc',
  presented: 'amber',
  cleared: 'emerald',
  returned: 'rose',
  stopped: 'rose',
  void: 'zinc',
};

type BankingKey = ParseKeys<'banking'>;

const PDC_STATUS_KEYS: Record<string, BankingKey> = {
  received: 'pdc.status.received',
  presented: 'pdc.status.presented',
  cleared: 'pdc.status.cleared',
  returned: 'pdc.status.returned',
  stopped: 'pdc.status.stopped',
  void: 'pdc.status.void',
};

export interface BankingPdcPanelProps {
  pdcs: PdcDto[];
  today: string;
  currencyPrefix: string;
}

export function BankingPdcPanel({ pdcs, today, currencyPrefix }: BankingPdcPanelProps) {
  const { t } = useTranslation(['banking', 'common']);
  const [filter, setFilter] = useState<'all' | 'PDCR' | 'PDCP'>('all');
  const { transitionPdc } = useBankingMutations();

  const filtered = filter === 'all' ? pdcs : pdcs.filter((p) => p.direction === filter);

  function statusLabel(status: string): string {
    const key = PDC_STATUS_KEYS[status];

    return key ? t(`banking:${key}`) : status;
  }

  async function handleAction(pdcId: string, event: 'PRESENT' | 'CLEAR' | 'BOUNCE' | 'STOP' | 'VOID') {
    try {
      const res = await transitionPdc.mutateAsync({
        pdcId,
        payload: { event, actionDate: today, allocationMode: 'pro_rata' },
      });

      toast.success(
        res.pdc.settlementVoucherNo
          ? t('banking:pdc.clearedPosted', { voucherNo: res.pdc.settlementVoucherNo })
          : t('banking:pdc.marked', { status: statusLabel(res.pdc.status) })
      );
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {([
          { id: 'all', label: t('banking:pdc.filterAll', { count: pdcs.length }) },
          { id: 'PDCR', label: t('banking:pdc.filterReceived') },
          { id: 'PDCP', label: t('banking:pdc.filterIssued') },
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
              <th className="px-4 py-3 text-start">{t('banking:pdc.typeCheque')}</th>
              <th className="px-4 py-3 text-start">{t('banking:pdc.party')}</th>
              <th className="px-4 py-3 text-start">{t('banking:pdc.depositDate')}</th>
              <th className="px-4 py-3 text-end">{t('common:fields.amount')}</th>
              <th className="px-4 py-3 text-start">{t('common:fields.status')}</th>
              <th className="px-4 py-3 text-end">{t('common:fields.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-zinc-500">
                  {t('banking:pdc.empty')}
                </td>
              </tr>
            ) : (
              filtered.map((pdc) => (
                <tr key={pdc.id}>
                  <td className="px-4 py-3 text-xs font-semibold text-zinc-950 dark:text-white">
                    <Badge color={pdc.direction === 'PDCR' ? 'emerald' : 'amber'} className="me-1.5">
                      {pdc.direction === 'PDCR' ? t('banking:pdc.received') : t('banking:pdc.issued')}
                    </Badge>
                    <span className="font-mono-num">{pdc.chequeNumber}</span>
                  </td>
                  <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">{pdc.partyName}</td>
                  <td className="px-4 py-3 font-mono-num text-xs text-zinc-500">{pdc.depositDate}</td>
                  <td className="px-4 py-3 text-end font-mono-num font-semibold">
                    {formatDisplayCurrency(pdc.amount, currencyPrefix)}
                  </td>
                  <td className="px-4 py-3">
                    <Badge color={PDC_BADGE_COLORS[pdc.status] ?? 'zinc'}>{statusLabel(pdc.status)}</Badge>
                  </td>
                  <td className="px-4 py-3 text-end">
                    <div className="inline-flex flex-wrap items-center justify-end gap-1">
                      {(pdc.status === 'received' || pdc.status === 'returned') && (
                        <>
                          <Button size="xs" variant="outline" disabled={transitionPdc.isPending} onClick={() => void handleAction(pdc.id, 'PRESENT')}>
                            {t('banking:pdc.present')}
                          </Button>
                          <Button size="xs" variant="ghost" disabled={transitionPdc.isPending} onClick={() => void handleAction(pdc.id, 'STOP')}>
                            {t('banking:pdc.stop')}
                          </Button>
                          <Button size="xs" variant="ghost" disabled={transitionPdc.isPending} onClick={() => void handleAction(pdc.id, 'VOID')}>
                            {t('common:actions.void')}
                          </Button>
                        </>
                      )}
                      {pdc.status === 'presented' && (
                        <>
                          <Button size="xs" disabled={transitionPdc.isPending} onClick={() => void handleAction(pdc.id, 'CLEAR')}>
                            {t('banking:pdc.clearPost')}
                          </Button>
                          <Button size="xs" variant="outline" disabled={transitionPdc.isPending} onClick={() => void handleAction(pdc.id, 'BOUNCE')}>
                            {t('banking:pdc.bounce')}
                          </Button>
                          <Button size="xs" variant="ghost" disabled={transitionPdc.isPending} onClick={() => void handleAction(pdc.id, 'STOP')}>
                            {t('banking:pdc.stop')}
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
