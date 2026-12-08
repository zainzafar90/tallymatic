import { useState } from 'react';
import { Factory, Plus, Ship } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { TableContainer } from '../../components/ui/table-container';
import { BomAssemblyDrawer, type BomDrawerKind } from './bom-assembly-drawer';
import { LandedCostLcDrawer, type ImportDrawerKind } from './landed-cost-lc-drawer';
import { useManufacturingMutations, useManufacturingOverview } from './manufacturing.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export function ManufacturingPage() {
  const { t } = useTranslation(['manufacturing', 'common']);
  const [bomKind, setBomKind] = useState<BomDrawerKind | null>(null);
  const [importKind, setImportKind] = useState<ImportDrawerKind | null>(null);
  const query = useManufacturingOverview();
  const { settleLc } = useManufacturingMutations();

  if (query.isPending && !query.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">{t('page.loading')}</div>;
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        {t('page.loadFailed')}
      </div>
    );
  }

  const data = query.data;

  async function quickSettleLc(id: string, rate: number) {
    try {
      const res = await settleLc.mutateAsync({ id, body: { settledDate: data.today, settlementRate: rate } });

      toast.success(t('page.toast.lcSettled', { lcNumber: res.lc.lcNumber }));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title={t('page.title')}
        subtitle={t('page.subtitle')}
        badge={
          <Badge color="emerald">
            <Factory className="size-3.5" /> {t('page.badge', {
              recipes: t('page.recipes', { count: data.summary.bomCount }),
              builds: t('page.builds', { count: data.summary.assemblyJobCount }),
            })}
          </Badge>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setBomKind('bom')}>
              <Plus className="size-4" /> {t('page.actions.newRecipe')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setBomKind('assembly')}>
              <Factory className="size-4" /> {t('page.actions.runAssembly')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setImportKind('landed')}>
              <Ship className="size-4" /> {t('page.actions.addImportCost')}
            </Button>
            <Button size="sm" onClick={() => setImportKind('lc')}>
              <Plus className="size-4" /> {t('page.actions.openLc')}
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <div className="text-xs text-zinc-500">{t('page.kpi.recipes')}</div>
          <div className="mt-1 font-mono-num text-xl font-bold">{data.summary.bomCount}</div>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <div className="text-xs text-zinc-500">{t('page.kpi.runs')}</div>
          <div className="mt-1 font-mono-num text-xl font-bold">{data.summary.assemblyJobCount}</div>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <div className="text-xs text-zinc-500">{t('page.kpi.landed')}</div>
          <div className="mt-1 font-mono-num text-xl font-bold">{formatCurrency(data.summary.totalLandedCharges)}</div>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <div className="text-xs text-zinc-500">{t('page.kpi.exposure')}</div>
          <div className="mt-1 font-mono-num text-xl font-bold">{formatCurrency(data.summary.openLcExposureBase)}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{t('page.assembly.heading')}</h3>
          <TableContainer>
            <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
              <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5">
                <tr>
                  <th className="px-3 py-2 text-start">{t('page.assembly.columns.job')}</th>
                  <th className="px-3 py-2 text-start">{t('page.assembly.columns.finishedSku')}</th>
                  <th className="px-3 py-2 text-end">{t('page.assembly.columns.qty')}</th>
                  <th className="px-3 py-2 text-end">{t('page.assembly.columns.unitCost')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                {data.assemblyJobs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-5 text-center text-zinc-500">
                      {t('page.assembly.empty')}
                    </td>
                  </tr>
                ) : (
                  data.assemblyJobs.map((j) => (
                    <tr key={j.id}>
                      <td className="px-3 py-2 font-mono-num font-semibold">{j.jobNumber}</td>
                      <td className="px-3 py-2">{j.finishedProductName}</td>
                      <td className="px-3 py-2 text-end font-mono-num">{j.qtyProduced}</td>
                      <td className="px-3 py-2 text-end font-mono-num font-semibold">{formatCurrency(j.unitCost)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TableContainer>
        </div>

        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{t('page.lc.heading')}</h3>
          <TableContainer>
            <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
              <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5">
                <tr>
                  <th className="px-3 py-2 text-start">{t('page.lc.columns.lcNumber')}</th>
                  <th className="px-3 py-2 text-start">{t('common:fields.supplier')}</th>
                  <th className="px-3 py-2 text-end">{t('page.lc.columns.baseAmount')}</th>
                  <th className="px-3 py-2 text-end">{t('common:fields.status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                {data.lettersOfCredit.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-5 text-center text-zinc-500">
                      {t('page.lc.empty')}
                    </td>
                  </tr>
                ) : (
                  data.lettersOfCredit.map((lc) => (
                    <tr key={lc.id}>
                      <td className="px-3 py-2 font-mono-num font-semibold">{lc.lcNumber}</td>
                      <td className="px-3 py-2">{lc.supplierName}</td>
                      <td className="px-3 py-2 text-end font-mono-num">{formatCurrency(lc.baseAmount)}</td>
                      <td className="px-3 py-2 text-end">
                        {lc.status !== 'settled' && lc.status !== 'cancelled' ? (
                          <Button size="sm" variant="outline" onClick={() => void quickSettleLc(lc.id, lc.exchangeRate)}>
                            {t('page.lc.settle')}
                          </Button>
                        ) : (
                          <Badge color={lc.status === 'settled' ? 'emerald' : 'zinc'}>{lc.status === 'settled' ? t('common:status.settled') : t('common:status.cancelled')}</Badge>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TableContainer>
        </div>
      </div>

      <BomAssemblyDrawer kind={bomKind} data={data} onClose={() => setBomKind(null)} />
      <LandedCostLcDrawer kind={importKind} data={data} onClose={() => setImportKind(null)} />
    </div>
  );
}
