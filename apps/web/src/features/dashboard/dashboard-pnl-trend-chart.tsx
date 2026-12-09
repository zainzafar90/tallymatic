import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { cn } from '../../components/ui/cn';
import { LOCALE_META } from '../../i18n/locale-meta';
import type { PnlSeriesPoint } from './dashboard.api';
import { DashboardChartGrid } from './dashboard-chart-axes';
import { computeBarSlotGeometry, formatMonthShort, niceChartMax } from './dashboard-chart.helpers';

export interface DashboardPnlTrendChartProps {
  series: PnlSeriesPoint[];
  months?: number;
  currencyPrefix: string;
}

export function DashboardPnlTrendChart({ series, months, currencyPrefix }: DashboardPnlTrendChartProps) {
  const { t } = useTranslation('dashboard');
  const { locale } = useLocale();
  const intlTag = LOCALE_META[locale].intlTag;
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const hasCostData = series.some((pt) => pt.expenses > 0 || pt.netProfit !== 0);
  const rawMax = Math.max(0, ...series.flatMap((p) => [p.revenue, p.expenses, Math.abs(p.netProfit)]));
  const maxVal = niceChartMax(rawMax);
  const totalRev = series.reduce((a, b) => a + b.revenue, 0);
  const totalExp = series.reduce((a, b) => a + b.expenses, 0);
  const totalProfit = series.reduce((a, b) => a + b.netProfit, 0);
  const active = hoverIdx !== null ? series[hoverIdx] : null;
  const shownRev = active ? active.revenue : totalRev;
  const shownProfit = active ? active.netProfit : totalProfit;
  const marginPct = shownRev > 0 ? Math.round((shownProfit / shownRev) * 1000) / 10 : 0;

  const width = 560;
  const height = 200;
  const padLeft = 46;
  const padRight = 14;
  const padTop = 18;
  const chartH = 142;
  const { colW, barW } = computeBarSlotGeometry(series.length, width, padLeft, padRight);

  const profitPoints = series
    .map((pt, idx) => `${padLeft + idx * colW + colW / 2},${padTop + chartH - (Math.max(0, pt.netProfit) / maxVal) * chartH}`)
    .join(' ');

  return (
    <div className="@container rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{t('pnlTrend.title')}</h3>
          <span className="w-11 shrink-0 rounded-md bg-zinc-950/[5%] py-0.5 text-center text-[11px] font-semibold text-zinc-700 dark:bg-white/10 dark:text-zinc-200">
            {active ? formatMonthShort(active.month, intlTag, active.label) : t('cashflow.monthsShort', { months: months ?? series.length })}
          </span>
        </div>

        {hasCostData && (
          <span className={cn('font-mono-num shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums', shownProfit >= 0 ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-rose-500/10 text-rose-600 dark:text-rose-400')}>
            {shownRev > 0 ? t('pnlTrend.margin', { pct: marginPct }) : '—'}
          </span>
        )}
      </div>

      <div className={cn('mt-3 grid gap-3 border-b border-zinc-950/5 pb-3 dark:border-white/5', hasCostData ? 'grid-cols-1 @sm:grid-cols-3' : 'grid-cols-1')}>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            <span className="size-2 shrink-0 rounded-full bg-emerald-600" />
            <span className="truncate">{t('pnlTrend.revenue')}</span>
          </p>
          <p className="font-mono-num mt-0.5 break-words text-xs font-semibold tabular-nums text-zinc-950 @sm:text-sm dark:text-white">
            <bdi dir="ltr">{formatDisplayCurrency(shownRev, currencyPrefix)}</bdi>
          </p>
        </div>
        {hasCostData && (
          <>
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                <span className="size-2 shrink-0 rounded-full bg-amber-500" />
                <span className="truncate">{t('pnlTrend.expenses')}</span>
              </p>
              <p className="font-mono-num mt-0.5 break-words text-xs font-semibold tabular-nums text-zinc-950 @sm:text-sm dark:text-white">
                <bdi dir="ltr">{formatDisplayCurrency(active ? active.expenses : totalExp, currencyPrefix)}</bdi>
              </p>
            </div>
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                <span className="h-0.5 w-3 shrink-0 rounded-full bg-zinc-900 dark:bg-zinc-100" />
                <span className="truncate">{t('pnlTrend.netProfit')}</span>
              </p>
              <p className={cn('font-mono-num mt-0.5 break-words text-xs font-semibold tabular-nums @sm:text-sm', shownProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400')}>
                <bdi dir="ltr">{formatDisplayCurrency(shownProfit, currencyPrefix)}</bdi>
              </p>
            </div>
          </>
        )}
      </div>

      <div className="mt-4 overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} className="h-48 w-full min-w-[340px]" role="img" aria-label={t('pnlTrend.ariaLabel')}>
          <DashboardChartGrid width={width} padLeft={padLeft} padRight={padRight} padTop={padTop} chartH={chartH} maxVal={maxVal} />

          {series.map((pt, idx) => {
            const cx = padLeft + idx * colW + colW / 2;
            const revH = pt.revenue > 0 ? Math.max(3, (pt.revenue / maxVal) * chartH) : 0;
            const expH = hasCostData && pt.expenses > 0 ? Math.max(3, (pt.expenses / maxVal) * chartH) : 0;
            const isHovered = hoverIdx === idx;
            const isDimmed = hoverIdx !== null && !isHovered;

            return (
              <g key={pt.month} onMouseEnter={() => setHoverIdx(idx)} onMouseLeave={() => setHoverIdx(null)} className="cursor-pointer">
                <rect x={cx - colW / 2} y={padTop} width={colW} height={chartH + 24} className={isHovered ? 'fill-zinc-950/[3%] dark:fill-white/[4%]' : 'fill-transparent'} />
                <rect x={hasCostData ? cx - barW - 1.5 : cx - barW / 2} y={padTop + chartH - revH} width={barW} height={revH} rx="4" className={cn('fill-emerald-600 dark:fill-emerald-500', isDimmed ? 'opacity-35' : 'opacity-95')} />
                {hasCostData && <rect x={cx + 1.5} y={padTop + chartH - expH} width={barW} height={expH} rx="4" className={cn('fill-amber-500 dark:fill-amber-400', isDimmed ? 'opacity-35' : 'opacity-85')} />}
                {(series.length <= 12 || idx % 2 === 0) && (
                  <text x={cx} y={padTop + chartH + 17} textAnchor="middle" className={cn('text-[10px] font-medium', isHovered ? 'fill-zinc-950 font-semibold dark:fill-white' : 'fill-zinc-500 dark:fill-zinc-400')}>
                    {formatMonthShort(pt.month, intlTag, pt.label)}
                  </text>
                )}
              </g>
            );
          })}

          {hasCostData && series.length > 1 && (
            <polyline fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" points={profitPoints} className="pointer-events-none stroke-zinc-900/80 dark:stroke-zinc-100/85" />
          )}
          {hasCostData && series.map((pt, idx) => (
            <circle
              key={`${pt.month}-profit`}
              cx={padLeft + idx * colW + colW / 2}
              cy={padTop + chartH - (Math.max(0, pt.netProfit) / maxVal) * chartH}
              r={hoverIdx === idx ? 4.5 : 3}
              strokeWidth="1.5"
              className="pointer-events-none fill-white stroke-zinc-900 dark:fill-zinc-900 dark:stroke-zinc-100"
            />
          ))}
        </svg>
      </div>
    </div>
  );
}
