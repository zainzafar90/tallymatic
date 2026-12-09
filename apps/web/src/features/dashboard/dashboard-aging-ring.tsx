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

const BUCKET_KEYS: Record<string, ParseKeys<'dashboard'>> = {
  future: 'aging.buckets.future',
  current: 'aging.buckets.current',
  d1_7: 'aging.buckets.d1_7',
  d8_14: 'aging.buckets.d8_14',
  d15_21: 'aging.buckets.d15_21',
  d22_28: 'aging.buckets.d22_28',
  older: 'aging.buckets.older',
};

const BUCKET_BAR_CLASSES = [
  'bg-emerald-600 dark:bg-emerald-500',
  'bg-teal-500 dark:bg-teal-400',
  'bg-amber-400 dark:bg-amber-400',
  'bg-amber-500 dark:bg-amber-500',
  'bg-orange-500 dark:bg-orange-400',
  'bg-orange-600 dark:bg-orange-500',
  'bg-rose-600 dark:bg-rose-500',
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
  const openCount = buckets.reduce((acc, b) => acc + b.count, 0);

  const bucketLabel = (bucket: AgingChartBucket): string => {
    const key = BUCKET_KEYS[bucket.key];

    return key ? t(key) : bucket.label;
  };

  const activeBucket = hoveredIdx !== null ? buckets[hoveredIdx] : null;
  const activePct = activeBucket && total > 0 ? Math.round((activeBucket.amount / total) * 1000) / 10 : null;

  return (
    <div className="@container flex flex-col rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{title}</h3>
          <p className="mt-0.5 break-words text-xs text-zinc-500 dark:text-zinc-400">{subtitle}</p>
        </div>
        <button
          type="button"
          onClick={onViewReport}
          className="inline-flex min-h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/10 hover:text-emerald-800 dark:text-emerald-400 dark:hover:text-emerald-300"
        >
          <span>{t('aging.report')}</span>
          <ArrowRight className="size-3 rtl:rotate-180" />
        </button>
      </div>

      {total <= 0 ? (
        <div className="mt-5 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-zinc-950/10 py-10 text-center dark:border-white/10">
          <CheckCircle2 className="size-7 text-emerald-600 dark:text-emerald-400" />
          <p className="mt-2 text-sm font-semibold text-zinc-900 dark:text-white">{t('aging.allSettled')}</p>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{t('aging.allSettledHint')}</p>
        </div>
      ) : (
        <div className="mt-4 flex flex-1 flex-col gap-5">
          <div>
            <div className="flex h-5 items-center justify-between gap-2">
              <p className="min-w-0 truncate text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                {activeBucket ? bucketLabel(activeBucket) : t('aging.totalOpen')}
              </p>
              <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                <span
                  aria-hidden={activePct === null}
                  className={cn(
                    'font-mono-num rounded-md bg-zinc-950/[5%] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-zinc-700 dark:bg-white/10 dark:text-zinc-200',
                    activePct === null && 'invisible'
                  )}
                >
                  {t('aging.sharePct', { pct: activePct ?? 0 })}
                </span>
                <span className="font-mono-num rounded-md border border-zinc-950/10 px-2 py-0.5 text-[11px] font-medium tabular-nums text-zinc-600 dark:border-white/10 dark:text-zinc-300">
                  {activeBucket
                    ? t('aging.docs', { count: activeBucket.count })
                    : t('aging.openCount', { count: openCount })}
                </span>
              </div>
            </div>
            <p className="font-mono-num mt-1 break-words text-2xl leading-8 font-bold tracking-tight tabular-nums text-zinc-950 dark:text-white">
              {formatDisplayCurrency(activeBucket ? activeBucket.amount : total, currencyPrefix)}
            </p>

            <div
              className="mt-3 flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-zinc-100 p-0.5 dark:bg-white/5"
              role="img"
              aria-label={title}
            >
              {buckets.map((bucket, idx) => {
                if (bucket.amount <= 0) {
                  return null;
                }

                const pct = Math.max(2, (bucket.amount / total) * 100);
                const isDimmed = hoveredIdx !== null && hoveredIdx !== idx;
                const barCls = BUCKET_BAR_CLASSES[idx % BUCKET_BAR_CLASSES.length] ?? 'bg-zinc-500';

                return (
                  <button
                    key={bucket.key}
                    type="button"
                    aria-label={`${bucketLabel(bucket)} ${formatDisplayCurrency(bucket.amount, currencyPrefix)}`}
                    onClick={onViewReport}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    style={{ width: `${pct}%` }}
                    className={cn(
                      'h-full cursor-pointer rounded-full transition-opacity',
                      barCls,
                      isDimmed ? 'opacity-25' : 'opacity-100'
                    )}
                  />
                );
              })}
            </div>
          </div>

          <div className="space-y-1">
            {buckets.map((bucket, idx) => {
              const pct = total > 0 ? Math.min(100, (bucket.amount / total) * 100) : 0;
              const isActive = hoveredIdx === idx;
              const hasBalance = bucket.amount > 0;
              const barCls = BUCKET_BAR_CLASSES[idx % BUCKET_BAR_CLASSES.length] ?? 'bg-zinc-500';
              let shareText = '—';

              if (pct >= 1) {
                shareText = `${Math.round(pct)}%`;
              } else if (pct > 0) {
                shareText = '<1%';
              }

              return (
                <button
                  key={bucket.key}
                  type="button"
                  onClick={onViewReport}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className={cn(
                    'flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs',
                    isActive ? 'bg-zinc-950/[5%] dark:bg-white/10' : 'hover:bg-zinc-950/[3%] dark:hover:bg-white/5',
                    !hasBalance && 'opacity-45'
                  )}
                >
                  <span className={cn('size-2 shrink-0 rounded-full', barCls)} />
                  <span className="w-24 shrink-0 truncate text-start font-medium text-zinc-700 dark:text-zinc-300">
                    {bucketLabel(bucket)}
                  </span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-white/10">
                    <div className={cn('h-full rounded-full', barCls)} style={{ width: `${pct}%` }} />
                  </div>
                  <span className="font-mono-num hidden w-9 shrink-0 text-end text-[11px] tabular-nums text-zinc-500 @sm:inline dark:text-zinc-400">
                    {shareText}
                  </span>
                  <span className="font-mono-num w-24 shrink-0 text-end font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                    <bdi dir="ltr">{formatCurrency(bucket.amount, '')}</bdi>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
