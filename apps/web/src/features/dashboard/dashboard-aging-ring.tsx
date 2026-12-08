import { useState } from 'react';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { formatCurrency, formatDisplayCurrency } from '../../app/format-currency';
import { cn } from '../../components/ui/cn';
import type { AgingChartBucket } from './dashboard.api';

export interface DashboardAgingRingProps {
  title: string;
  subtitle: string;
  currencyPrefix: string;
  buckets: AgingChartBucket[];
  total: number;
  onViewReport: () => void;
}

/* Chronological urgency ramp: emerald (Not Yet Due) -> rose (>28d overdue) */
const BUCKET_KEYS: Record<string, ParseKeys<'dashboard'>> = {
  future: 'aging.buckets.future',
  current: 'aging.buckets.current',
  d1_7: 'aging.buckets.d1_7',
  d8_14: 'aging.buckets.d8_14',
  d15_21: 'aging.buckets.d15_21',
  d22_28: 'aging.buckets.d22_28',
  older: 'aging.buckets.older',
};

const SLICE_COLORS = [
  '#059669',
  '#0d9488',
  '#0284c7',
  '#eab308',
  '#d97706',
  '#ea580c',
  '#be123c',
];

export function DashboardAgingRing({
  title,
  subtitle,
  currencyPrefix,
  buckets,
  total,
  onViewReport,
}: DashboardAgingRingProps) {
  const { t } = useTranslation('dashboard');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  const safeTotal = total > 0 ? total : 1;

  let offset = 0;
  const segments = buckets.map((bucket, idx) => {
    const share = total > 0 ? bucket.amount / safeTotal : 0;
    const len = share * circumference;
    const seg = { bucket, idx, len, offset, color: SLICE_COLORS[idx % SLICE_COLORS.length] ?? '#64748b' };

    offset += len;

    return seg;
  });

  const active = hoveredIdx !== null ? segments[hoveredIdx] : null;
  const bucketLabel = (bucket: AgingChartBucket): string => {
    const key = BUCKET_KEYS[bucket.key];

    return key ? t(key) : bucket.label;
  };
  const centerLabel = active ? bucketLabel(active.bucket) : t('aging.totalOpen');
  const centerAmount = active ? active.bucket.amount : total;
  const centerSub = active ? t('aging.docs', { count: active.bucket.count }) : t('aging.openCount', { count: buckets.reduce((a, b) => a + b.count, 0) });

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{title}</h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">{subtitle}</p>
        </div>
        <button
          type="button"
          onClick={onViewReport}
          className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 dark:text-emerald-400 dark:hover:text-emerald-300"
        >
          <span>{t('aging.report')}</span>
          <ArrowRight className="size-3 rtl:rotate-180" />
        </button>
      </div>

      {total <= 0 ? (
        <div className="mt-6 flex flex-col items-center justify-center rounded-xl border border-dashed border-zinc-950/10 py-10 text-center dark:border-white/10">
          <CheckCircle2 className="size-7 text-emerald-600 dark:text-emerald-400" />
          <p className="mt-2 text-sm font-semibold text-zinc-900 dark:text-white">{t('aging.allSettled')}</p>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{t('aging.allSettledHint')}</p>
        </div>
      ) : (
        <div className="mt-4 flex flex-col items-center gap-4">
          <div className="relative flex size-40 shrink-0 items-center justify-center">
            <svg viewBox="0 0 140 140" className="size-40 -rotate-90" role="img" aria-label={title}>
              <circle cx="70" cy="70" r={radius} fill="none" stroke="currentColor" strokeWidth="12" className="text-zinc-100 dark:text-white/5" />
              {segments.map((seg) => {
                if (seg.len <= 0) {
                  return null;
                }

                const isDimmed = hoveredIdx !== null && hoveredIdx !== seg.idx;

                return (
                  <circle
                    key={seg.bucket.key}
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={hoveredIdx === seg.idx ? 15 : 12}
                    strokeDasharray={`${Math.max(seg.len - 1.5, 0)} ${circumference}`}
                    strokeDashoffset={-seg.offset}
                    opacity={isDimmed ? 0.3 : 1}
                    className="cursor-pointer transition-all duration-150"
                    onMouseEnter={() => setHoveredIdx(seg.idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                  />
                );
              })}
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
              <span className="text-[10px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">{centerLabel}</span>
              <span className="font-mono-num mt-0.5 text-sm font-bold text-zinc-950 dark:text-white">{formatDisplayCurrency(centerAmount, currencyPrefix)}</span>
              <span className="text-[10px] text-zinc-500 dark:text-zinc-400">{centerSub}</span>
            </div>
          </div>

          <div className="w-full min-w-0 flex-1 space-y-1.5">
            {segments.map((seg) => {
              const pct = total > 0 ? Math.min(100, (seg.bucket.amount / total) * 100) : 0;
              const isActive = hoveredIdx === seg.idx;

              return (
                <div
                  key={seg.bucket.key}
                  onMouseEnter={() => setHoveredIdx(seg.idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className={cn(
                    'flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-xs transition-colors',
                    isActive ? 'bg-zinc-950/5 dark:bg-white/10' : 'hover:bg-zinc-950/[3%] dark:hover:bg-white/5'
                  )}
                >
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: seg.color }} />
                  <span className="w-24 shrink-0 truncate font-medium text-zinc-700 dark:text-zinc-300">{bucketLabel(seg.bucket)}</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-white/10">
                    <div className="h-full rounded-full transition-all duration-150" style={{ width: `${pct}%`, backgroundColor: seg.color }} />
                  </div>
                  <span className="font-mono-num w-24 shrink-0 text-end font-semibold text-zinc-900 dark:text-zinc-100">
                    <bdi dir="ltr">{formatCurrency(seg.bucket.amount, '')}</bdi>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
