import { Badge } from '../../components/ui/badge';
import type { ReportEngineItem } from './reports.types';

export interface ReportEngineRowProps {
  engine: ReportEngineItem;
}

export function ReportEngineRow({ engine }: ReportEngineRowProps) {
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
        <Badge color="emerald">Included ({engine.planRequired.replace('_', ' ')})</Badge>
      </div>

      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {engine.samplePresets.map((preset) => (
          <span
            key={preset}
            className="rounded-md border border-zinc-950/10 bg-zinc-50 px-2 py-0.5 text-xs text-zinc-700 dark:border-white/10 dark:bg-white/5 dark:text-zinc-300"
          >
            {preset}
          </span>
        ))}
      </div>
    </div>
  );
}
