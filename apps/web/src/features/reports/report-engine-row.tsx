import { Lock, Play } from 'lucide-react';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import type { ReportEngineItem } from './reports.types';

export interface ReportEngineRowProps {
  engine: ReportEngineItem;
  onRunEngine: (engine: ReportEngineItem, preset?: string) => void;
}

export function ReportEngineRow({ engine, onRunEngine }: ReportEngineRowProps) {
  return (
    <div className="p-4 hover:bg-zinc-950/[2.5%] dark:hover:bg-white/[3%]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-zinc-950 dark:text-white">{engine.name}</h3>
            <Badge color="zinc" className="font-mono-num">
              {engine.presetCount} presets
            </Badge>
            {engine.supportsCashBasis && <Badge color="sky">Accrual + Cash</Badge>}
          </div>
          <p className="mt-1 text-sm/6 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
            {engine.description}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {engine.entitled ? (
            <>
              <Badge color="emerald">Included ({engine.planRequired.replace('_', ' ')})</Badge>
              <Button size="xs" variant="outline" onClick={() => onRunEngine(engine)}>
                <Play className="size-3" /> Run
              </Button>
            </>
          ) : (
            <Badge color="amber">
              <Lock className="size-3" /> Requires {engine.planRequired.replace('_', ' ')}
            </Badge>
          )}
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {engine.samplePresets.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => onRunEngine(engine, preset)}
            className="cursor-pointer rounded-md border border-zinc-950/10 bg-zinc-50 px-2 py-0.5 text-xs text-zinc-700 hover:border-zinc-950/30 hover:text-zinc-950 dark:border-white/10 dark:bg-white/5 dark:text-zinc-300 dark:hover:border-white/30"
          >
            {preset}
          </button>
        ))}
      </div>
    </div>
  );
}
