import { useState, type FormEvent } from 'react';
import { Building2, Calculator, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SectionHeader } from '../../components/ui/section-header';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { TableContainer } from '../../components/ui/table-container';
import { useOperationPrint } from '../manufacturing/use-operation-print';
import { FixedAssetDrawer, type FixedAssetDrawerKind } from './fixed-asset-drawer';
import type { FixedAssetsOverviewDto } from './fixed-assets.api';
import { useFixedAssetsMutations, useFixedAssetsOverview } from './fixed-assets.queries';
import { apiErrorMessage } from '../../app/api-error-message';
import { hasSessionPermission } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';

type AssetRow = FixedAssetsOverviewDto['assets'][number];

export function FixedAssetsPage() {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['fixed-assets', 'common']);
  const [drawerKind, setDrawerKind] = useState<FixedAssetDrawerKind | null>(null);
  const [disposing, setDisposing] = useState<AssetRow | null>(null);
  const [disposalDate, setDisposalDate] = useState('');
  const [proceedsMajor, setProceedsMajor] = useState('');
  const query = useFixedAssetsOverview();
  const { data: session } = useSessionQuery();
  const print = useOperationPrint(query.data?.hideCostAndMargin);
  const { dispose } = useFixedAssetsMutations();

  if (query.isPending && !query.data) {
    return <PageSkeleton variant="table" label={t('loading')} />;
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        {t('loadFailed')}
      </div>
    );
  }

  const data = query.data;
  const hideCost = Boolean(data.hideCostAndMargin);
  const canRegister = hasSessionPermission(session, 'asset_register', 'add');
  const canRunDep = hasSessionPermission(session, 'depreciation_runs', 'add') && !hideCost;
  const canDispose = hasSessionPermission(session, 'asset_disposals', 'add') && !hideCost;
  const formatAmount = (value: number) => (hideCost ? 'Hidden' : formatDisplayCurrency(value, currencyPrefix));

  function renderStatusCell(a: AssetRow) {
    if (a.status === 'disposed') {
      return <Badge color="zinc">{t('disposed')}</Badge>;
    }

    if (canDispose) {
      return <Button size="sm" variant="dangerOutline" onClick={() => openDispose(a)}>{t('dispose')}</Button>;
    }

    return <Badge color="emerald">{a.status === 'fully_depreciated' ? 'Fully Depreciated' : t('common:status.active')}</Badge>;
  }

  function openDispose(asset: AssetRow) {
    setDisposing(asset);
    setDisposalDate(data.today);
    setProceedsMajor(String(asset.netBookValue));
  }

  async function submitDispose(e: FormEvent) {
    e.preventDefault();

    if (!disposing) {
      return;
    }

    try {
      const res = await dispose.mutateAsync({
        id: disposing.id,
        body: { disposalDate: disposalDate || data.today, proceedsMajor: proceedsMajor.trim() || '0' },
      });

      toast.success(t('toast.disposed', { assetCode: res.asset.assetCode }));
      setDisposing(null);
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
          (canRunDep || canRegister) ? (
            <div className="flex flex-wrap gap-2">
              {canRunDep && (
                <Button size="sm" variant="outline" onClick={() => setDrawerKind('depreciation')}>
                  <Calculator className="size-4" /> {t('runDepreciation')}
                </Button>
              )}
              {canRegister && (
                <Button size="sm" variant="primary" onClick={() => setDrawerKind('register')}>
                  <Plus className="size-4" /> {t('registerAsset')}
                </Button>
              )}
            </div>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <div className="text-xs text-zinc-500">{t('summary.grossCost')}</div>
          <div className="mt-1 font-mono-num text-xl font-bold">{formatAmount(data.summary.totalCost)}</div>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <div className="text-xs text-zinc-500">{t('summary.accumulatedDep')}</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-amber-600">{formatAmount(data.summary.totalAccumulatedDep)}</div>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <div className="text-xs text-zinc-500">{t('summary.bookValue')}</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-emerald-600">{formatAmount(data.summary.totalNetBookValue)}</div>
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
                <td colSpan={6} className="px-4 py-6 text-center text-zinc-500">{t('empty')}</td>
              </tr>
            ) : (
              data.assets.map((a) => (
                <tr key={a.id}>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                      <span>{a.name}</span>
                      {a.category && <Badge color="zinc">{a.category}</Badge>}
                      {a.sourceBillNumber && <Badge color="sky">{a.sourceBillNumber}</Badge>}
                    </div>
                    <div className="font-mono-num text-[11px] text-zinc-500">
                      {a.assetCode} · {t('acquired')} {a.acquisitionDate}
                      {a.branchName ? ` · ${a.branchName}` : ''}
                    </div>
                    {print.button('FA', a.id, a.assetCode)}
                  </td>
                  <td className="px-4 py-2.5 uppercase">
                    <div>{a.method} ({a.usefulLifeMonths}m)</div>
                    {a.depreciationStartPolicy === 'pro_rata' && <div className="text-[10px] normal-case text-zinc-400">Pro-rata first month</div>}
                  </td>
                  <td className="px-4 py-2.5 text-end font-mono-num">{formatAmount(a.cost)}</td>
                  <td className="px-4 py-2.5 text-end font-mono-num">
                    <div>{formatAmount(a.accumulatedDep)}</div>
                    {!hideCost && (a.openingAccumulatedDep ?? 0) > 0 && (
                      <div className="text-[10px] text-zinc-400">Opening: {formatDisplayCurrency(a.openingAccumulatedDep ?? 0, currencyPrefix)}</div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-end font-mono-num font-semibold">{formatAmount(a.netBookValue)}</td>
                  <td className="px-4 py-2.5 text-end">{renderStatusCell(a)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableContainer>

      {print.preview}
      <FixedAssetDrawer kind={drawerKind} data={data} onClose={() => setDrawerKind(null)} />

      <SheetDialog
        isOpen={Boolean(disposing)}
        onClose={() => setDisposing(null)}
        title={disposing ? `Dispose ${disposing.assetCode} · ${disposing.name}` : t('dispose')}
        subtitle="Posts disposal journal, derecognizes accumulated depreciation, and books gain or loss."
        size="md"
      >
        <form className="space-y-4" onSubmit={(e) => void submitDispose(e)}>
          <div className="grid grid-cols-2 gap-3">
            <Input type="date" label="Disposal Date" value={disposalDate} onChange={(e) => setDisposalDate(e.target.value)} required />
            <Input label={`Sale Proceeds (${currencyPrefix})`} value={proceedsMajor} onChange={(e) => setProceedsMajor(e.target.value)} isMono required />
          </div>
          {disposing && (
            <p className="rounded-lg bg-zinc-50 px-3 py-2 font-mono-num text-xs text-zinc-600 dark:bg-white/5 dark:text-zinc-300">
              Current Net Book Value: {formatDisplayCurrency(disposing.netBookValue, currencyPrefix)}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setDisposing(null)}>{t('common:actions.cancel')}</Button>
            <Button type="submit" variant="danger" disabled={dispose.isPending}>
              {dispose.isPending ? t('common:states.saving') : t('dispose')}
            </Button>
          </div>
        </form>
      </SheetDialog>
    </div>
  );
}
