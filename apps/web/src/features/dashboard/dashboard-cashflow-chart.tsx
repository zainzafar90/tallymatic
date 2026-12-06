import { useState } from 'react';
import { formatCurrency } from '../../app/format-currency';
import { cn } from '../../components/ui/cn';
import type { CashFlowPoint } from './dashboard.api';

export interface DashboardCashflowChartProps {
  series: CashFlowPoint[];
  months: number;
  currencyPrefix: string;
  onChangeMonths: (months: number) => void;
}

const MONTH_CHOICES = [3, 6, 12] as const;

export function DashboardCashflowChart({
  series,
  months,
  currencyPrefix,
  onChangeMonths,
}: DashboardCashflowChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const maxVal = Math.max(1, ...series.flatMap((p) => [p.cashIn, p.cashOut]));
  const totalIn = series.reduce((a, b) => a + b.cashIn, 0);
  const totalOut = series.reduce((a, b) => a + b.cashOut, 0);
  const active = hoverIdx !== null ? series[hoverIdx] : null;

  const width = 560;
  const height = 180;
  const padX = 24;
  const padTop = 16;
  const chartH = 132;
  const colW = series.length > 0 ? (width - padX * 2) / series.length : 40;
  const barW = Math.min(18, Math.max(8, colW * 0.28));

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Cash Flow (Bank & Cash)</h3>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs">
            {active ? (
              <>
                <span className="font-semibold text-zinc-900 dark:text-white">{active.month}</span>
                <span className="font-mono-num text-emerald-700 dark:text-emerald-400">
                  In {formatCurrency(active.cashIn, currencyPrefix)}
                </span>
                <span className="font-mono-num text-rose-700 dark:text-rose-400">
                  Out {formatCurrency(active.cashOut, currencyPrefix)}
                </span>
                <span className="font-mono-num text-zinc-600 dark:text-zinc-300">
                  Net {formatCurrency(active.net, currencyPrefix)}
                </span>
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5 text-zinc-600 dark:text-zinc-300">
                  <span className="size-2 rounded-full bg-emerald-600" />
                  In {formatCurrency(totalIn, currencyPrefix)}
                </span>
                <span className="inline-flex items-center gap-1.5 text-zinc-600 dark:text-zinc-300">
                  <span className="size-2 rounded-full bg-rose-500" />
                  Out {formatCurrency(totalOut, currencyPrefix)}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="inline-flex rounded-lg border border-zinc-950/10 bg-zinc-50 p-0.5 dark:border-white/10 dark:bg-white/5">
          {MONTH_CHOICES.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onChangeMonths(m)}
              className={cn(
                'cursor-pointer rounded-md px-2 py-1 text-[11px] font-semibold transition',
                months === m
                  ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                  : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
              )}
            >
              {m}M
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} className="h-48 w-full min-w-[340px]" role="img" aria-label="Monthly Cash Flow Chart">
          {[0, 0.25, 0.5, 0.75, 1].map((step) => {
            const y = padTop + chartH * (1 - step);

            return (
              <line
                key={step}
                x1={padX}
                x2={width - padX}
                y1={y}
                y2={y}
                stroke="currentColor"
                strokeDasharray={step === 0 ? undefined : '2 4'}
                className="text-zinc-200 dark:text-white/10"
              />
            );
          })}

          {series.map((pt, idx) => {
            const cx = padX + idx * colW + colW / 2;
            const inH = Math.max(pt.cashIn > 0 ? 3 : 0, (pt.cashIn / maxVal) * chartH);
            const outH = Math.max(pt.cashOut > 0 ? 3 : 0, (pt.cashOut / maxVal) * chartH);
            const isHovered = hoverIdx === idx;

            return (
              <g
                key={pt.month}
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                className="cursor-pointer"
              >
                <rect
                  x={cx - colW / 2}
                  y={padTop}
                  width={colW}
                  height={chartH + 24}
                  fill={isHovered ? 'currentColor' : 'transparent'}
                  className="text-zinc-950/[3%] dark:text-white/[4%]"
                />
                {isHovered && (
                  <line
                    x1={cx}
                    x2={cx}
                    y1={padTop}
                    y2={padTop + chartH}
                    stroke="currentColor"
                    strokeWidth="1"
                    className="text-zinc-400 dark:text-zinc-500"
                  />
                )}
                <rect
                  x={cx - barW - 1.5}
                  y={padTop + chartH - inH}
                  width={barW}
                  height={inH}
                  rx="3"
                  fill="#059669"
                  opacity={hoverIdx === null || isHovered ? 0.95 : 0.45}
                />
                <rect
                  x={cx + 1.5}
                  y={padTop + chartH - outH}
                  width={barW}
                  height={outH}
                  rx="3"
                  fill="#f43f5e"
                  opacity={hoverIdx === null || isHovered ? 0.9 : 0.4}
                />
                <text
                  x={cx}
                  y={padTop + chartH + 16}
                  textAnchor="middle"
                  className="fill-zinc-500 text-[10px] font-medium dark:fill-zinc-400"
                >
                  {pt.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
