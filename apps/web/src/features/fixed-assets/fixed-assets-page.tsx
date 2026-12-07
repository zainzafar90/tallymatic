import { useState } from 'react';
import { Building2, Calculator, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { TableContainer } from '../../components/ui/table-container';
import { FixedAssetDrawer, type FixedAssetDrawerKind } from './fixed-asset-drawer';
import { useFixedAssetsMutations, useFixedAssetsOverview } from './fixed-assets.queries';

export function FixedAssetsPage() {
  const [drawerKind, setDrawerKind] = useState<FixedAssetDrawerKind | null>(null);
  const query = useFixedAssetsOverview();
  const { dispose } = useFixedAssetsMutations();

  if (query.isPending && !query.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading Fixed Assets register...</div>;
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        Failed to load Fixed Assets data.
      </div>
    );
  }

  const data = query.data;

  async function quickDispose(id: string, nbv: number) {
    try {
      const res = await dispose.mutateAsync({ id, body: { disposalDate: data.today, proceedsMajor: nbv } });

      toast.success(`Disposed ${res.asset.assetCode}`);
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Fixed Assets & Depreciation"
        subtitle="Track business equipment, run monthly depreciation (Straight-Line or Reducing Balance), and record asset sales."
        badge={
          <Badge color="sky">
            <Building2 className="size-3.5" /> {data.summary.activeCount} Active Assets
          </Badge>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setDrawerKind('depreciation')}>
              <Calculator className="size-4" /> Run Depreciation
            </Button>
            <Button size="sm" onClick={() => setDrawerKind('register')}>
              <Plus className="size-4" /> Register Asset
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <div className="text-xs text-zinc-500">Gross Asset Cost</div>
          <div className="mt-1 font-mono-num text-xl font-bold">{formatCurrency(data.summary.totalCost)}</div>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <div className="text-xs text-zinc-500">Accumulated Depreciation</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-amber-600">{formatCurrency(data.summary.totalAccumulatedDep)}</div>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <div className="text-xs text-zinc-500">Current Book Value</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-emerald-600">{formatCurrency(data.summary.totalNetBookValue)}</div>
        </div>
      </div>

      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
          <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5">
            <tr>
              <th className="px-4 py-2.5 text-start">Asset</th>
              <th className="px-4 py-2.5 text-start">Method</th>
              <th className="px-4 py-2.5 text-end">Cost</th>
              <th className="px-4 py-2.5 text-end">Accum Dep</th>
              <th className="px-4 py-2.5 text-end">NBV</th>
              <th className="px-4 py-2.5 text-end">Status / Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {data.assets.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-zinc-500">
                  No fixed assets registered yet.
                </td>
              </tr>
            ) : (
              data.assets.map((a) => (
                <tr key={a.id}>
                  <td className="px-4 py-2.5">
                    <div className="font-semibold">{a.name}</div>
                    <div className="font-mono-num text-[11px] text-zinc-500">{a.assetCode} · Acq {a.acquisitionDate}</div>
                  </td>
                  <td className="px-4 py-2.5 uppercase">{a.method} ({a.usefulLifeMonths}m)</td>
                  <td className="px-4 py-2.5 text-end font-mono-num">{formatCurrency(a.cost)}</td>
                  <td className="px-4 py-2.5 text-end font-mono-num">{formatCurrency(a.accumulatedDep)}</td>
                  <td className="px-4 py-2.5 text-end font-mono-num font-semibold">{formatCurrency(a.netBookValue)}</td>
                  <td className="px-4 py-2.5 text-end">
                    {a.status !== 'disposed' ? (
                      <Button size="sm" variant="outline" onClick={() => void quickDispose(a.id, a.netBookValue)}>
                        Dispose
                      </Button>
                    ) : (
                      <Badge color="zinc">Disposed</Badge>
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
