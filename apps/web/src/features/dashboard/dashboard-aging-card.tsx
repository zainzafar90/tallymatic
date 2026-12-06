import { formatCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import type { AgingSummary } from './dashboard.api';

export interface DashboardAgingCardProps {
  title: string;
  subtitle: string;
  currencyPrefix: string;
  aging: AgingSummary;
  tone: 'emerald' | 'rose';
}

const BUCKET_META = [
  { key: 'current', label: 'Current', barClass: 'bg-emerald-500' },
  { key: 'd1To30', label: '1-30d', barClass: 'bg-sky-500' },
  { key: 'd31To60', label: '31-60d', barClass: 'bg-amber-500' },
  { key: 'd61To90', label: '61-90d', barClass: 'bg-orange-500' },
  { key: 'd90Plus', label: '90+d', barClass: 'bg-rose-500' },
] as const;

export function DashboardAgingCard({
  title,
  subtitle,
  currencyPrefix,
  aging,
  tone,
}: DashboardAgingCardProps) {
  const denom = aging.total > 0 ? aging.total : 1;

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{title}</h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">{subtitle}</p>
        </div>
        <Badge color={tone} className="font-mono-num">
          {formatCurrency(aging.total, currencyPrefix)}
        </Badge>
      </div>

      <div className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-white/10">
        {BUCKET_META.map((b) => {
          const val = aging[b.key];
          const pct = Math.max(0, (val / denom) * 100);

          if (pct <= 0) {
            return null;
          }

          return <div key={b.key} className={b.barClass} style={{ width: `${pct}%` }} />;
        })}
      </div>

      <div className="mt-3 grid grid-cols-5 gap-1.5 text-center">
        {BUCKET_META.map((b) => (
          <div key={b.key} className="rounded-lg bg-zinc-50 px-1.5 py-2 dark:bg-white/[4%]">
            <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">{b.label}</p>
            <p className="font-mono-num mt-0.5 truncate text-xs font-semibold text-zinc-950 dark:text-white">
              {formatCurrency(aging[b.key], '')}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
