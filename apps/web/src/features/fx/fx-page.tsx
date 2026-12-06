import { useState } from 'react';
import { Globe, Plus, RefreshCw } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { TableContainer } from '../../components/ui/table-container';
import { FxActionDrawer, type FxActionKind } from './fx-action-drawer';
import { useFxOverview } from './fx.queries';

export function FxPage() {
  const [drawerKind, setDrawerKind] = useState<FxActionKind | null>(null);
  const { t } = useLocale();
  const query = useFxOverview();

  if (query.isPending && !query.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading multi-currency FX desk...</div>;
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        Failed to load FX overview.
      </div>
    );
  }

  const data = query.data;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Multi-Currency & FX Revaluation"
        subtitle={`Base Currency ${data.baseCurrency} · Exact 8dp integer conversion and period-end FXR gain/loss posting`}
        badge={
          <Badge color="emerald">
            <Globe className="size-3.5" /> {data.supportedCurrencyCount} ISO-4217 Currencies
          </Badge>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setDrawerKind('rate')}>
              <Plus className="size-4" />
              <span>Set Spot Rate</span>
            </Button>
            <Button size="sm" onClick={() => setDrawerKind('revalue')}>
              <RefreshCw className="size-4" />
              <span>Run FX Revaluation</span>
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-2 lg:col-span-5">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Active Spot Exchange Rates</h3>
          <TableContainer>
            <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
              <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
                <tr>
                  <th className="px-4 py-2.5 text-start">Pair</th>
                  <th className="px-4 py-2.5 text-start">Effective</th>
                  <th className="px-4 py-2.5 text-end">Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                {data.rates.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-4 py-5 text-center text-zinc-500">
                      No custom FX spot rates set yet.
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
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Period-End FX Revaluations (FXR)</h3>
          <TableContainer>
            <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
              <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
                <tr>
                  <th className="px-3 py-2.5 text-start">Voucher</th>
                  <th className="px-3 py-2.5 text-start">Account</th>
                  <th className="px-3 py-2.5 text-end">Foreign Bal</th>
                  <th className="px-3 py-2.5 text-end">Closing Rate</th>
                  <th className="px-3 py-2.5 text-end">Gain / Loss</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                {data.revaluations.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-5 text-center text-zinc-500">
                      No FX revaluations posted yet.
                    </td>
                  </tr>
                ) : (
                  data.revaluations.map((rev) => (
                    <tr key={rev.id}>
                      <td className="px-3 py-2.5 font-mono-num font-semibold">{rev.voucherNo}</td>
                      <td className="px-3 py-2.5">
                        {rev.accountCode} {rev.accountName}
                      </td>
                      <td className="px-3 py-2.5 text-end font-mono-num">
                        {rev.currencyCode} {rev.foreignBalance.toLocaleString()}
                      </td>
                      <td className="px-3 py-2.5 text-end font-mono-num">{rev.closingRate.toFixed(4)}</td>
                      <td className="px-3 py-2.5 text-end font-mono-num">
                        <Badge color={rev.gainLoss >= 0 ? 'emerald' : 'rose'}>
                          {rev.gainLoss >= 0 ? '+' : ''}
                          {formatCurrency(rev.gainLoss, t.currencyPrefix)}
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
    </div>
  );
}
