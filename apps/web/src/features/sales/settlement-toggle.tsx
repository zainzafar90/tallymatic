import type { KeyboardEvent } from 'react';
import { cn } from '../../components/ui/cn';
import type { Settlement } from './settlement-plan';

export interface SettlementToggleProps {
  value: Settlement;
  nowLabel: string;
  laterLabel: string;
  ariaLabel: string;
  disabled?: boolean;
  onChange: (value: Settlement) => void;
}

const ARROW_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

export function SettlementToggle({ value, nowLabel, laterLabel, ariaLabel, disabled = false, onChange }: SettlementToggleProps) {
  const options: Array<{ id: Settlement; label: string }> = [
    { id: 'now', label: nowLabel },
    { id: 'later', label: laterLabel },
  ];

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!ARROW_KEYS.has(event.key)) {
      return;
    }

    const next: Settlement = value === 'now' ? 'later' : 'now';

    event.preventDefault();
    onChange(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-settlement="${next}"]`)?.focus();
  }

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
      className="inline-flex rounded-lg border border-zinc-950/10 bg-zinc-100 p-0.5 dark:border-white/10 dark:bg-white/5"
    >
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          role="radio"
          data-settlement={opt.id}
          aria-checked={value === opt.id}
          tabIndex={value === opt.id ? 0 : -1}
          disabled={disabled}
          onClick={() => onChange(opt.id)}
          className={cn(
            'cursor-pointer rounded-md px-3.5 py-1 text-xs font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50',
            value === opt.id
              ? 'bg-white text-emerald-700 shadow-xs hover:bg-white dark:bg-zinc-800 dark:text-emerald-400 dark:hover:bg-zinc-800'
              : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
