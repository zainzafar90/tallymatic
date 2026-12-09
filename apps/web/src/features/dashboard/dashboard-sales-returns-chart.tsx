import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { cn } from '../../components/ui/cn';
import { LOCALE_META } from '../../i18n/locale-meta';
import type { SalesReturnsPoint } from './dashboard.api';
import { DashboardChartGrid } from './dashboard-chart-axes';
import { formatMonthShort, niceChartMax } from './dashboard-chart.helpers';

export interface DashboardSalesReturnsChartProps {
  series: SalesReturnsPoint[];
  months?: number;
  currencyPrefix: string;
  onViewInvoices: () => void;
}

export function DashboardSalesReturnsChart({ series, months, currencyPrefix, onViewInvoices }: DashboardSalesReturnsChartProps) {
  const { t } = useTranslation('dashboard');
  const { locale } = useLocale();
  const intlTag = LOCALE_META[locale].intlTag;
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const rawMax = Math.max(0, ...series.map((p) => Math.max(p.grossSales, p.netSales + p.returns)));
  const maxVal = niceChartMax(rawMax);
  const totalGross = series.reduce((a, b) => a + b.grossSales, 0);
  const totalReturns = series.reduce((a, b) => a + b.returns, 0);
  const totalNet = series.reduce((a, b) => a + b.netSales, 0);
  const totalInvoiceCount = series.reduce((a, b) => a + b.invoiceCount, 0);
  const totalReturnCount = series.reduce((a, b) => a + b.returnCount, 0);
  const active = hoverIdx !== null ? series[hoverIdx] : null;
  const shownGross = active ? active.grossSales : totalGross;
  const shownReturns = active ? active.returns : totalReturns;
  const shownNet = active ? active.netSales : totalNet;
  const shownInvCount = active ? active.invoiceCount : totalInvoiceCount;
  const shownRetCount = active ? active.returnCount : totalReturnCount;
  const returnRatePct = shownGross > 0 ? Math.round((shownReturns / shownGross) * 1000) / 10 : 0;

  const width = 560;
  const height = 200;
  const padLeft = 46;
  const padRight = 14;
  const padTop = 18;
  const chartH = 142;
  const colW = series.length > 0 ? (width - padLeft - padRight) / series.length : 60;
  const barW = Math.min(34, Math.max(12, colW * 0.48));

  return (
    <div className="@container rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{t('salesReturns.title')}</h3>
          <span className="w-11 shrink-0 rounded-md bg-zinc-950/[5%] py-0.5 text-center text-[11px] font-semibold text-zinc-700 dark:bg-white/10 dark:text-zinc-200">
            {active ? formatMonthShort(active.month, intlTag, active.label) : t('cashflow.monthsShort', { months: months ?? series.length })}
          </span>
        </div>

        <button type="button" onClick={onViewInvoices} className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400">
          {t('salesReturns.viewInvoices')} <ArrowRight className="size-3 " />
        </button>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 border-b @sm:grid-cols-3 border-zinc-950/5 pb-3 dark:border-white/5">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            <span className="size-2 shrink-0 rounded-full bg-emerald-600" />
            <span className="truncate">{t('salesReturns.netSales')}</span>
          </p>
          <p className="font-mono-num mt-0.5 break-words text-xs font-semibold tabular-nums text-zinc-950 @sm:text-sm dark:text-white">
            <bdi dir="ltr">{formatDisplayCurrency(shownNet, currencyPrefix)}</bdi>
          </p>
        </div>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            <span className="size-2 shrink-0 rounded-full bg-rose-500" />
            <span className="truncate">{t('salesReturns.returns')}</span>
          </p>
          <p className="font-mono-num mt-0.5 break-words text-xs font-semibold tabular-nums text-rose-600 @sm:text-sm dark:text-rose-400">
            <bdi dir="ltr">{formatDisplayCurrency(shownReturns, currencyPrefix)}</bdi>
          </p>
        </div>
        <div className="min-w-0">
          <p className="font-mono-num break-words text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
            {shownRetCount} / {shownInvCount}
          </p>
          <p className="font-mono-num mt-0.5 break-words text-xs font-semibold tabular-nums text-rose-600 @sm:text-sm dark:text-rose-400">
            {t('salesReturns.returnRate', { pct: returnRatePct })}
          </p>
        </div>
      </div>

      <div className="mt-4 overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} className="h-48 w-full min-w-[340px]" role="img" aria-label={t('salesReturns.ariaLabel')}>
          <DashboardChartGrid width={width} padLeft={padLeft} padRight={padRight} padTop={padTop} chartH={chartH} maxVal={maxVal} />

          {series.map((pt, idx) => {
            const cx = padLeft + idx * colW + colW / 2;
            const totalH = pt.grossSales > 0 ? Math.max(3, (pt.grossSales / maxVal) * chartH) : 0;
            const netH = totalH > 0 && pt.grossSales > 0 ? Math.max(0, (Math.max(0, pt.netSales) / pt.grossSales) * totalH) : 0;
            const retH = totalH > 0 ? Math.max(pt.returns > 0 ? 3 : 0, totalH - netH) : 0;
            const isHovered = hoverIdx === idx;
            const isDimmed = hoverIdx !== null && !isHovered;

            return (
              <g key={pt.month} onMouseEnter={() => setHoverIdx(idx)} onMouseLeave={() => setHoverIdx(null)} className="cursor-pointer">
                <rect x={cx - colW / 2} y={padTop} width={colW} height={chartH + 24} className={isHovered ? 'fill-zinc-950/[3%] dark:fill-white/[4%]' : 'fill-transparent'} />
                {netH > 0 && <rect x={cx - barW / 2} y={padTop + chartH - netH} width={barW} height={netH} rx={retH > 0 ? '2' : '4'} className={cn('fill-emerald-600 dark:fill-emerald-500', isDimmed ? 'opacity-35' : 'opacity-95')} />}
                {retH > 0 && <rect x={cx - barW / 2} y={padTop + chartH - netH - retH} width={barW} height={Math.max(0, retH - 1.5)} rx="3" className={cn('fill-rose-500 dark:fill-rose-400', isDimmed ? 'opacity-35' : 'opacity-95')} />}
                {(series.length <= 12 || idx % 2 === 0) && (
                  <text x={cx} y={padTop + chartH + 17} textAnchor="middle" className={cn('text-[10px] font-medium', isHovered ? 'fill-zinc-950 font-semibold dark:fill-white' : 'fill-zinc-500 dark:fill-zinc-400')}>
                    {formatMonthShort(pt.month, intlTag, pt.label)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
