import { useState } from 'react';
import { Building2, Calculator, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { TableContainer } from '../../components/ui/table-container';
import { FixedAssetDrawer, type FixedAssetDrawerKind } from './fixed-asset-drawer';
import { useFixedAssetsMutations, useFixedAssetsOverview } from './fixed-assets.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export function FixedAssetsPage() {
  const { t } = useTranslation(['fixed-assets', 'common']);
  const [drawerKind, setDrawerKind] = useState<FixedAssetDrawerKind | null>(null);
  const query = useFixedAssetsOverview();
  const { dispose } = useFixedAssetsMutations();

  if (query.isPending && !query.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">{t('loading')}</div>;
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        {t('loadFailed')}
      </div>
    );
  }

  const data = query.data;

  async function quickDispose(id: string, nbv: number) {
    try {
      const res = await dispose.mutateAsync({ id, body: { disposalDate: data.today, proceedsMajor: nbv } });

      toast.success(t('toast.disposed', { assetCode: res.asset.assetCode }));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title={t('title')}
        subtitle={t('subtitle')}
        badge={
          <Badge color="sky">
            <Building2 className="size-3.5" /> {t('activeAssets', { count: data.summary.activeCount })}
          </Badge>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setDrawerKind('depreciation')}>
              <Calculator className="size-4" /> {t('runDepreciation')}
            </Button>
            <Button size="sm" onClick={() => setDrawerKind('register')}>
              <Plus className="size-4" /> {t('registerAsset')}
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <div className="text-xs text-zinc-500">{t('summary.grossCost')}</div>
          <div className="mt-1 font-mono-num text-xl font-bold">{formatCurrency(data.summary.totalCost)}</div>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <div className="text-xs text-zinc-500">{t('summary.accumulatedDep')}</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-amber-600">{formatCurrency(data.summary.totalAccumulatedDep)}</div>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <div className="text-xs text-zinc-500">{t('summary.bookValue')}</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-emerald-600">{formatCurrency(data.summary.totalNetBookValue)}</div>
        </div>
      </div>

      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
          <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5">
            <tr>
              <th className="px-4 py-2.5 text-start">{t('columns.asset')}</th>
              <th className="px-4 py-2.5 text-start">{t('columns.method')}</th>
              <th className="px-4 py-2.5 text-end">{t('columns.cost')}</th>
              <th className="px-4 py-2.5 text-end">{t('columns.accumulatedDep')}</th>
              <th className="px-4 py-2.5 text-end">{t('columns.nbv')}</th>
              <th className="px-4 py-2.5 text-end">{t('columns.statusAction')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {data.assets.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-zinc-500">
                  {t('empty')}
                </td>
              </tr>
            ) : (
              data.assets.map((a) => (
                <tr key={a.id}>
                  <td className="px-4 py-2.5">
                    <div className="font-semibold">{a.name}</div>
                    <div className="font-mono-num text-[11px] text-zinc-500">{a.assetCode} · {t('acquired')} {a.acquisitionDate}</div>
                  </td>
                  <td className="px-4 py-2.5 uppercase">{a.method} ({a.usefulLifeMonths}m)</td>
                  <td className="px-4 py-2.5 text-end font-mono-num">{formatCurrency(a.cost)}</td>
                  <td className="px-4 py-2.5 text-end font-mono-num">{formatCurrency(a.accumulatedDep)}</td>
                  <td className="px-4 py-2.5 text-end font-mono-num font-semibold">{formatCurrency(a.netBookValue)}</td>
                  <td className="px-4 py-2.5 text-end">
                    {a.status !== 'disposed' ? (
                      <Button size="sm" variant="outline" onClick={() => void quickDispose(a.id, a.netBookValue)}>
                        {t('dispose')}
                      </Button>
                    ) : (
                      <Badge color="zinc">{t('disposed')}</Badge>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableContainer>

      <FixedAssetDrawer kind={drawerKind} data={data} onClose={() => setDrawerKind(null)} />
    </div>
  );
}
