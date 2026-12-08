import { formatCompactAxis } from './dashboard-chart.helpers';

export interface DashboardChartGridProps {
  width: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  chartH: number;
  maxVal: number;
  steps?: number[];
  labelSteps?: number[];
}

export function DashboardChartGrid({
  width,
  padLeft,
  padRight,
  padTop,
  chartH,
  maxVal,
  steps = [0, 0.5, 1],
  labelSteps = [0, 0.5, 1],
}: DashboardChartGridProps) {
  return (
    <>
      {steps.map((step) => {
        const y = padTop + chartH * (1 - step);
        const showLabel = labelSteps.includes(step);

        return (
          <g key={step}>
            <line
              x1={padLeft}
              x2={width - padRight}
              y1={y}
              y2={y}
              strokeDasharray={step === 0 ? undefined : '3 4'}
              className={step === 0 ? 'stroke-zinc-200 dark:stroke-white/15' : 'stroke-zinc-200/80 dark:stroke-white/10'}
            />
            {showLabel && (
              <text x={padLeft - 8} y={y + 3} textAnchor="end" className="font-mono-num fill-zinc-400 text-[10px] dark:fill-zinc-500">
                {formatCompactAxis(maxVal * step)}
              </text>
            )}
          </g>
        );
      })}
    </>
  );
}
