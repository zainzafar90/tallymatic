import { Lock, Play, Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { useReportLabels } from './report-labels';
import type { ReportEngineItem } from './reports.types';

export interface ReportEngineRowProps {
  engine: ReportEngineItem;
  favouriteSet: Set<string>;
  onRunEngine: (engine: ReportEngineItem, preset?: string) => void;
  onToggleStar: (reportKey: string) => void;
}

export function ReportEngineRow({ engine, favouriteSet, onRunEngine, onToggleStar }: ReportEngineRowProps) {
  const { t } = useTranslation('reports');
  const labels = useReportLabels();

  return (
    <div className="p-4 hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-zinc-950 dark:text-white">{labels.engineName(engine)}</h3>
            <Badge color="zinc" className="font-mono-num">
              {t('engineRow.presets', { count: engine.presetCount })}
            </Badge>
            {engine.supportsCashBasis && <Badge color="sky">{t('engineRow.accrualCash')}</Badge>}
          </div>
          <p className="mt-1 text-sm/6 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">{labels.engineDescription(engine)}</p>
        </div>
        <div className="flex items-center gap-2">
          {engine.entitled ? (
            <Button size="xs" variant="outline" onClick={() => onRunEngine(engine)}>
              <Play className="size-3" /> {t('engineRow.run')}
            </Button>
          ) : (
            <Badge color="amber">
              <Lock className="size-3" /> {t('engineRow.requires', { plan: labels.planLabel(engine.planRequired) })}
            </Badge>
          )}
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {engine.samplePresets.map((preset) => {
          const reportKey = `${engine.id}:${preset}`;
          const isStarred = favouriteSet.has(reportKey);

          return (
            <div
              key={preset}
              className="inline-flex items-center overflow-hidden rounded-md border border-zinc-950/10 bg-zinc-50 dark:border-white/10 dark:bg-white/5"
            >
              <button
                type="button"
                onClick={() => onToggleStar(reportKey)}
                aria-label={t('engineRow.toggleFavourite', { preset: labels.presetLabel(engine.id, preset) })}
                className="cursor-pointer px-1.5 py-1 text-zinc-400 hover:text-amber-500"
              >
                <Star className={isStarred ? 'size-3 fill-amber-400 text-amber-500' : 'size-3'} />
              </button>
              <button
                type="button"
                onClick={() => onRunEngine(engine, preset)}
                className="cursor-pointer py-0.5 pe-2 text-xs text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white"
              >
                {labels.presetLabel(engine.id, preset)}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
