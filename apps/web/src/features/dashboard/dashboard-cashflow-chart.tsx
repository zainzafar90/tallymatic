import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { cn } from '../../components/ui/cn';
import { LOCALE_META } from '../../i18n/locale-meta';
import type { CashFlowPoint } from './dashboard.api';
import { DashboardChartGrid } from './dashboard-chart-axes';
import { computeBarSlotGeometry, formatMonthShort, niceChartMax } from './dashboard-chart.helpers';

export interface DashboardCashflowChartProps {
  series: CashFlowPoint[];
  months: number;
  currencyPrefix: string;
  onChangeMonths: (months: number) => void;
}

const MONTH_CHOICES = [3, 6, 12, 18, 24] as const;

export function DashboardCashflowChart({ series, months, currencyPrefix, onChangeMonths }: DashboardCashflowChartProps) {
  const { t } = useTranslation('dashboard');
  const { locale } = useLocale();
  const intlTag = LOCALE_META[locale].intlTag;
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const rawMax = Math.max(0, ...series.flatMap((p) => [p.cashIn, p.cashOut, Math.abs(p.net)]));
  const maxVal = niceChartMax(rawMax);
  const totalIn = series.reduce((a, b) => a + b.cashIn, 0);
  const totalOut = series.reduce((a, b) => a + b.cashOut, 0);
  const totalNet = totalIn - totalOut;
  const active = hoverIdx !== null ? series[hoverIdx] : null;
  const shownNet = active ? active.net : totalNet;

  const width = 640;
  const height = 212;
  const padLeft = 46;
  const padRight = 14;
  const padTop = 18;
  const chartH = 152;
  const { colW, barW } = computeBarSlotGeometry(series.length, width, padLeft, padRight);

  const netPoints = series
    .map((pt, idx) => `${padLeft + idx * colW + colW / 2},${padTop + chartH - (Math.max(0, pt.net) / maxVal) * chartH}`)
    .join(' ');

  return (
    <div className="@container min-w-0 overflow-hidden rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{t('cashflow.title')}</h3>
          <span className="w-11 shrink-0 rounded-md bg-zinc-950/[5%] py-0.5 text-center text-[11px] font-semibold text-zinc-700 dark:bg-white/10 dark:text-zinc-200">
            {active ? formatMonthShort(active.month, intlTag, active.label) : t('cashflow.monthsShort', { months })}
          </span>
        </div>

        <div className="inline-flex shrink-0 rounded-lg border border-zinc-950/10 bg-zinc-50 p-0.5 dark:border-white/10 dark:bg-white/5">
          {MONTH_CHOICES.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onChangeMonths(m)}
              className={cn(
                'cursor-pointer rounded-md px-2 py-1 text-[11px] font-semibold',
                months === m ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950' : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
              )}
            >
              {t('cashflow.monthsShort', { months: m })}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 border-b @sm:grid-cols-3 border-zinc-950/5 pb-3 dark:border-white/5">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            <span className="size-2 shrink-0 rounded-full bg-emerald-600" />
            <span className="truncate">{t('cashflow.in')}</span>
          </p>
          <p className="font-mono-num mt-0.5 break-words text-xs font-semibold tabular-nums text-zinc-950 @sm:text-sm dark:text-white">
            <bdi dir="ltr">{formatDisplayCurrency(active ? active.cashIn : totalIn, currencyPrefix)}</bdi>
          </p>
        </div>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            <span className="size-2 shrink-0 rounded-full bg-rose-500" />
            <span className="truncate">{t('cashflow.out')}</span>
          </p>
          <p className="font-mono-num mt-0.5 break-words text-xs font-semibold tabular-nums text-zinc-950 @sm:text-sm dark:text-white">
            <bdi dir="ltr">{formatDisplayCurrency(active ? active.cashOut : totalOut, currencyPrefix)}</bdi>
          </p>
        </div>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            <span className="h-0.5 w-3 shrink-0 rounded-full bg-zinc-900 dark:bg-zinc-100" />
            <span className="truncate">{t('cashflow.net')}</span>
          </p>
          <p className={cn('font-mono-num mt-0.5 break-words text-xs font-semibold tabular-nums @sm:text-sm', shownNet >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400')}>
            <bdi dir="ltr">{formatDisplayCurrency(shownNet, currencyPrefix)}</bdi>
          </p>
        </div>
      </div>

      <div className="relative mt-4 overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} className="h-52 w-full min-w-[360px]" role="img" aria-label={t('cashflow.ariaLabel')}>
          <DashboardChartGrid
            width={width}
            padLeft={padLeft}
            padRight={padRight}
            padTop={padTop}
            chartH={chartH}
            maxVal={maxVal}
            steps={[0, 0.25, 0.5, 0.75, 1]}
          />

          {series.map((pt, idx) => {
            const cx = padLeft + idx * colW + colW / 2;
            const inH = pt.cashIn > 0 ? Math.max(3, (pt.cashIn / maxVal) * chartH) : 0;
            const outH = pt.cashOut > 0 ? Math.max(3, (pt.cashOut / maxVal) * chartH) : 0;
            const isHovered = hoverIdx === idx;
            const isDimmed = hoverIdx !== null && !isHovered;

            return (
              <g key={pt.month} onMouseEnter={() => setHoverIdx(idx)} onMouseLeave={() => setHoverIdx(null)} className="cursor-pointer">
                <rect
                  x={cx - colW / 2}
                  y={padTop}
                  width={colW}
                  height={chartH + 26}
                  className={isHovered ? 'fill-zinc-950/[3%] dark:fill-white/[4%]' : 'fill-transparent'}
                />
                {isHovered && <line x1={cx} x2={cx} y1={padTop} y2={padTop + chartH} strokeDasharray="2 3" className="stroke-zinc-400 dark:stroke-zinc-500" />}
                <rect x={cx - barW - 2} y={padTop + chartH - inH} width={barW} height={inH} rx="4" className={cn('fill-emerald-600 dark:fill-emerald-500', isDimmed ? 'opacity-40' : 'opacity-95')} />
                <rect x={cx + 2} y={padTop + chartH - outH} width={barW} height={outH} rx="4" className={cn('fill-rose-500 dark:fill-rose-400', isDimmed ? 'opacity-35' : 'opacity-90')} />
                {(series.length <= 12 || idx % 2 === 0) && (
                  <text x={cx} y={padTop + chartH + 17} textAnchor="middle" className={cn('text-[10px] font-medium', isHovered ? 'fill-zinc-950 font-semibold dark:fill-white' : 'fill-zinc-500 dark:fill-zinc-400')}>
                    {formatMonthShort(pt.month, intlTag, pt.label)}
                  </text>
                )}
              </g>
            );
          })}

          {series.length > 1 && (
            <polyline fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" points={netPoints} className="pointer-events-none stroke-zinc-900/80 dark:stroke-zinc-100/85" />
          )}
          {series.map((pt, idx) => {
            const cx = padLeft + idx * colW + colW / 2;
            const y = padTop + chartH - (Math.max(0, pt.net) / maxVal) * chartH;

            return (
              <circle
                key={`${pt.month}-net`}
                cx={cx}
                cy={y}
                r={hoverIdx === idx ? 4.5 : 3}
                strokeWidth="1.5"
                className="pointer-events-none fill-white stroke-zinc-900 dark:fill-zinc-900 dark:stroke-zinc-100"
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
}
