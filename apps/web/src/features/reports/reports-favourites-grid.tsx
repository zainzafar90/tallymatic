import { Play, Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui/badge';
import { useReportLabels } from './report-labels';
import type { ReportEngineItem } from './reports.types';

export interface ReportsFavouritesGridProps {
  favouriteKeys: string[];
  engines: ReportEngineItem[];
  onRun: (engine: ReportEngineItem, preset: string) => void;
  onToggleStar: (reportKey: string) => void;
}

export function ReportsFavouritesGrid({
  favouriteKeys,
  engines,
  onRun,
  onToggleStar,
}: ReportsFavouritesGridProps) {
  const { t } = useTranslation('reports');
  const labels = useReportLabels();
  const byId = new Map(engines.map((e) => [e.id, e]));
  const items = favouriteKeys
    .map((key) => {
      const idx = key.indexOf(':');
      const engineId = idx > 0 ? key.slice(0, idx) : key;
      const preset = idx > 0 ? key.slice(idx + 1) : '';
      const engine = byId.get(engineId);

      return engine ? { key, engine, preset: preset || engine.samplePresets[0] || engine.name } : null;
    })
    .filter((v): v is { key: string; engine: ReportEngineItem; preset: string } => v !== null);

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-zinc-950/15 bg-zinc-50/60 p-8 text-center text-sm text-zinc-500 dark:border-white/15 dark:bg-white/[2%] dark:text-zinc-400">
        {t('favourites.empty')}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
      {items.map((item, idx) => (
        <div
          key={item.key}
          className="flex items-center justify-between gap-3 rounded-xl border border-zinc-950/10 bg-white px-4 py-3 transition hover:border-zinc-950/20 dark:border-white/10 dark:bg-zinc-900/60 dark:hover:border-white/20"
        >
          <button
            type="button"
            onClick={() => onRun(item.engine, item.preset)}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-start"
          >
            <span className="font-mono-num flex size-6 shrink-0 items-center justify-center rounded-md bg-zinc-100 text-xs font-semibold text-zinc-600 dark:bg-white/10 dark:text-zinc-300">
              {idx + 1}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-zinc-950 dark:text-white">{labels.presetLabel(item.engine.id, item.preset)}</p>
              <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">{labels.engineName(item.engine)}</p>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-1.5">
            {item.engine.supportsCashBasis && (
              <Badge color="sky" className="hidden text-[10px] sm:inline-flex">
                {t('favourites.accrualCash')}
              </Badge>
            )}
            <button
              type="button"
              onClick={() => onToggleStar(item.key)}
              aria-label={t('favourites.remove', { preset: labels.presetLabel(item.engine.id, item.preset) })}
              className="cursor-pointer rounded-md p-1.5 text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-500/10"
            >
              <Star className="size-4 fill-amber-400" />
            </button>
            <button
              type="button"
              onClick={() => onRun(item.engine, item.preset)}
              aria-label={t('favourites.run', { preset: labels.presetLabel(item.engine.id, item.preset) })}
              className="cursor-pointer rounded-md border border-zinc-950/10 p-1.5 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/10"
            >
              <Play className="size-3.5" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
