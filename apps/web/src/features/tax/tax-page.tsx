import { useState } from 'react';
import { Landmark, Plus } from 'lucide-react';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { SectionHeader } from '../../components/ui/section-header';
import { StatusBadge } from '../../components/ui/status-badge';
import { TableContainer } from '../../components/ui/table-container';
import { TaxAnnexSection } from './tax-annex-section';
import { TaxActionDrawer, type TaxActionKind } from './tax-action-drawer';
import { useTaxMutations, useTaxOverview } from './tax.queries';
import { apiErrorMessage } from '../../app/api-error-message';

const FISCAL_MODE_KEYS: Record<string, ParseKeys<'tax'>> = {
  live: 'page.fiscalModes.live',
  sandbox: 'page.testMode',
  off: 'page.fiscalModes.off',
};

export function TaxPage() {
  const [drawerKind, setDrawerKind] = useState<TaxActionKind | null>(null);
  const { t } = useTranslation(['tax', 'common']);
  const { currencyPrefix } = useLocale();
  const taxQuery = useTaxOverview();
  const { updateRate } = useTaxMutations();

  async function handleToggleRate(id: string, status: string) {
    const next = status === 'active' ? 'inactive' : 'active';

    try {
      await updateRate.mutateAsync({ id, payload: { status: next } });
      toast.success(next === 'active' ? t('page.rateActivated') : t('page.rateArchived'));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  if (taxQuery.isPending && !taxQuery.data) {
    return <PageSkeleton variant="table" label={t('page.loading')} />;
  }

  if (taxQuery.isError || !taxQuery.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        {t('page.loadFailed')}
      </div>
    );
  }

  const data = taxQuery.data;

  return (
    <div className="space-y-6">
      <SectionHeader
        title={t('page.title')}
        subtitle={t('page.subtitle')}
        badge={<Badge color="zinc">{t('page.fbrBadge', { mode: t(FISCAL_MODE_KEYS[data.organization.fiscalMode] ?? 'page.fiscalModes.unknown') })}</Badge>}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setDrawerKind('wht_remit')}>
              <Landmark className="size-4" />
              <span>{t('page.payWht')}</span>
            </Button>
            <Button size="sm" onClick={() => setDrawerKind('rate')}>
              <Plus className="size-4" />
              <span>{t('page.addRate')}</span>
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: t('page.cards.collected'), value: formatDisplayCurrency(data.summary.outputGst, currencyPrefix), cls: 'text-zinc-950 dark:text-white' },
          { label: t('page.cards.credit'), value: formatDisplayCurrency(data.summary.inputGst, currencyPrefix), cls: 'text-zinc-950 dark:text-white' },
          {
            label: t('page.cards.netPayable'),
            value: formatDisplayCurrency(data.summary.netGstPayable, currencyPrefix),
            cls: data.summary.netGstPayable > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400',
          },
          {
            label: t('page.cards.whtPayable'),
            value: formatDisplayCurrency(data.summary.whtPayable, currencyPrefix),
            cls: data.summary.whtPayable > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400',
          },
        ].map((card) => (
          <div key={card.label} className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">{card.label}</p>
            <p className={`mt-1 font-mono-num text-lg font-bold ${card.cls}`}>{card.value}</p>
          </div>
        ))}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('page.ratesTitle')}</h3>
        <TableContainer>
          <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
            <thead className="bg-zinc-50 text-xs font-semibold uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-2.5 text-start">{t('common:fields.type')}</th>
                <th className="px-4 py-2.5 text-start">{t('common:fields.code')}</th>
                <th className="px-4 py-2.5 text-start">{t('common:fields.name')}</th>
                <th className="px-4 py-2.5 text-end">{t('page.columns.rate')}</th>
                <th className="px-4 py-2.5 text-end">{t('page.columns.nonFiler')}</th>
                <th className="px-4 py-2.5 text-start">{t('common:fields.status')}</th>
                <th className="px-4 py-2.5 text-end">{t('common:fields.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {data.rates.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-5 text-center text-xs text-zinc-500">
                    {t('page.emptyRates')}
                  </td>
                </tr>
              ) : (
                data.rates.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5"><Badge color="zinc">{r.taxType}</Badge></td>
                    <td className="px-4 py-2.5 font-mono-num text-xs font-semibold">{r.code}</td>
                    <td className="px-4 py-2.5 text-xs">{r.name}</td>
                    <td className="px-4 py-2.5 text-end font-mono-num text-xs">{r.ratePct}%</td>
                    <td className="px-4 py-2.5 text-end font-mono-num text-xs">
                      {r.additionalRatePct > 0 ? `+${r.additionalRatePct}%` : '—'}
                    </td>
                    <td className="px-4 py-2.5"><StatusBadge status={r.status} /></td>
                    <td className="px-4 py-2.5 text-end">
                      <Button size="xs" variant="outline" disabled={updateRate.isPending} onClick={() => void handleToggleRate(r.id, r.status)}>
                        {r.status === 'active' ? t('page.archive') : t('page.activate')}
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableContainer>
      </div>

      <TaxAnnexSection isRegistered={Boolean(data.organization.ntn || data.organization.stn)} />

      <TaxActionDrawer kind={drawerKind} data={data} onClose={() => setDrawerKind(null)} />
    </div>
  );
}
