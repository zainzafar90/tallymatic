import { cn } from '../../components/ui/cn';
import type { Settlement } from './settlement-plan';

export interface SettlementToggleProps {
  value: Settlement;
  nowLabel: string;
  laterLabel: string;
  ariaLabel: string;
  onChange: (value: Settlement) => void;
}

export function SettlementToggle({ value, nowLabel, laterLabel, ariaLabel, onChange }: SettlementToggleProps) {
  const options: Array<{ id: Settlement; label: string }> = [
    { id: 'now', label: nowLabel },
    { id: 'later', label: laterLabel },
  ];

  return (
    <div role="radiogroup" aria-label={ariaLabel} className="inline-flex rounded-lg border border-zinc-950/10 bg-zinc-100 p-0.5 dark:border-white/10 dark:bg-white/5">
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          role="radio"
          aria-checked={value === opt.id}
          onClick={() => onChange(opt.id)}
          className={cn(
            'cursor-pointer rounded-md px-4 py-1.5 text-sm font-semibold transition-colors sm:text-xs',
            value === opt.id
              ? 'bg-white text-emerald-700 shadow-xs dark:bg-zinc-800 dark:text-emerald-400'
              : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
