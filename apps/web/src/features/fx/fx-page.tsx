import { useState } from 'react';
import { Globe, Plus, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { SectionHeader } from '../../components/ui/section-header';
import { TableContainer } from '../../components/ui/table-container';
import { FxActionDrawer, type FxActionKind } from './fx-action-drawer';
import { FxMonthEndDrawer } from './fx-month-end-drawer';
import { useFxOverview } from './fx.queries';

export function FxPage() {
  const [drawerKind, setDrawerKind] = useState<FxActionKind | null>(null);
  const [monthEndOpen, setMonthEndOpen] = useState(false);
  const { t } = useTranslation(['fx', 'common']);
  const { currencyPrefix } = useLocale();
  const query = useFxOverview();

  if (query.isPending && !query.data) {
    return <PageSkeleton variant="table" label={t('page.loading')} />;
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        {t('page.loadFailed')}
      </div>
    );
  }

  const data = query.data;

  return (
    <div className="space-y-6">
      <SectionHeader
        title={t('page.title')}
        subtitle={t('page.subtitle', { base: data.baseCurrency })}
        badge={
          <Badge color="emerald">
            <Globe className="size-3.5" /> {t('page.badge', { count: data.supportedCurrencyCount })}
          </Badge>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setDrawerKind('rate')}>
              <Plus className="size-4" />
              <span>{t('page.setRate')}</span>
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDrawerKind('revalue')}>
              <RefreshCw className="size-4" />
              <span>{t('page.runReval')}</span>
            </Button>
            <Button size="sm" variant="primary" onClick={() => setMonthEndOpen(true)}>
              <RefreshCw className="size-4" />
              <span>Month-End Auto Reval</span>
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-2 lg:col-span-5">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('page.ratesTitle')}</h3>
          <TableContainer>
            <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
              <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
                <tr>
                  <th className="px-4 py-2.5 text-start">{t('page.pair')}</th>
                  <th className="px-4 py-2.5 text-start">{t('page.effective')}</th>
                  <th className="px-4 py-2.5 text-end">{t('page.rate')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                {data.rates.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-4 py-5 text-center text-zinc-500">
                      {t('page.noRates')}
                    </td>
                  </tr>
                ) : (
                  data.rates.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2.5 font-mono-num font-semibold">
                        {r.currencyCode} / {data.baseCurrency}
                      </td>
                      <td className="px-4 py-2.5 font-mono-num text-zinc-500">{r.effectiveDate}</td>
                      <td className="px-4 py-2.5 text-end font-mono-num font-semibold">{r.rateToBase.toFixed(4)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TableContainer>
        </div>

        <div className="space-y-2 lg:col-span-7">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('page.revalTitle')}</h3>
          <TableContainer>
            <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
              <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
                <tr>
                  <th className="px-3 py-2.5 text-start">{t('page.voucher')}</th>
                  <th className="px-3 py-2.5 text-start">{t('common:fields.account')}</th>
                  <th className="px-3 py-2.5 text-end">{t('page.foreignBal')}</th>
                  <th className="px-3 py-2.5 text-end">{t('page.closingRate')}</th>
                  <th className="px-3 py-2.5 text-end">{t('page.gainLoss')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                {data.revaluations.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-5 text-center text-zinc-500">
                      {t('page.noReval')}
                    </td>
                  </tr>
                ) : (
                  data.revaluations.map((rev) => (
                    <tr key={rev.id}>
                      <td className="px-3 py-2.5 font-mono-num font-semibold">
                        <div>{rev.voucherNo}</div>
                        {rev.reversalDate && (
                          <div className="text-[10px] font-normal text-zinc-500">Auto-rev {rev.reversalDate}</div>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        {rev.accountCode} {rev.accountName}
                      </td>
                      <td className="px-3 py-2.5 text-end font-mono-num">
                        {formatDisplayCurrency(rev.foreignBalance, rev.currencyCode)}
                      </td>
                      <td className="px-3 py-2.5 text-end font-mono-num">{rev.closingRate.toFixed(4)}</td>
                      <td className="px-3 py-2.5 text-end font-mono-num">
                        <Badge color={rev.gainLoss >= 0 ? 'emerald' : 'rose'}>
                          {rev.gainLoss >= 0 ? '+' : ''}
                          {formatDisplayCurrency(rev.gainLoss, currencyPrefix)}
                        </Badge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TableContainer>
        </div>
      </div>

      <FxActionDrawer kind={drawerKind} data={data} onClose={() => setDrawerKind(null)} />
      <FxMonthEndDrawer isOpen={monthEndOpen} data={data} onClose={() => setMonthEndOpen(false)} />
    </div>
  );
}
