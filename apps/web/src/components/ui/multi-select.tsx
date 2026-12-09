import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from './cn';
import type { SelectOption } from './select';

export interface MultiSelectProps {
  ariaLabel: string;
  value: string[];
  options: SelectOption[];
  allLabel: string;
  countLabel: (count: number) => string;
  clearLabel: string;
  className?: string;
  onChange: (value: string[]) => void;
}

export function summarizeSelection(value: string[], options: SelectOption[], allLabel: string, countLabel: (count: number) => string): string {
  if (value.length === 0) {
    return allLabel;
  }

  if (value.length === 1) {
    return options.find((opt) => opt.value === value[0])?.label ?? allLabel;
  }

  return countLabel(value.length);
}

export function MultiSelect({ ariaLabel, value, options, allLabel, countLabel, clearLabel, className, onChange }: MultiSelectProps) {
  const summary = summarizeSelection(value, options, allLabel, countLabel);

  return (
    <Listbox value={value} multiple onChange={onChange}>
      <div className={cn('relative', className)}>
        <ListboxButton
          aria-label={ariaLabel}
          className="group relative flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-zinc-950/10 bg-white py-2.5 ps-3.5 pe-9 text-start text-base/6 text-zinc-950 shadow-2xs transition-colors hover:border-zinc-950/20 focus:outline-none data-focus:border-zinc-950 sm:py-1.5 sm:ps-3 sm:text-sm/6 dark:border-white/10 dark:bg-zinc-900/90 dark:text-zinc-100 dark:hover:border-white/20 dark:data-focus:border-white/40"
        >
          <span className="truncate font-medium">{summary}</span>
          <span className="pointer-events-none absolute inset-y-0 end-0 flex items-center pe-2.5">
            <ChevronDown className="size-4 text-zinc-400 transition-transform duration-150 group-data-open:rotate-180 dark:text-zinc-500" />
          </span>
        </ListboxButton>

        <ListboxOptions
          transition
          anchor={{ to: 'bottom start', gap: 6, padding: 12 }}
          className="z-[80] max-h-72 min-w-[var(--button-width)] max-w-[calc(100vw-2rem)] origin-top overflow-y-auto rounded-xl bg-white/95 p-1 shadow-xl ring-1 ring-zinc-950/10 backdrop-blur-xl transition-[transform,opacity] duration-150 ease-out focus:outline-none data-closed:scale-95 data-closed:opacity-0 dark:bg-zinc-900/95 dark:ring-white/15"
        >
          {value.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="mb-1 w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-start text-xs font-medium text-emerald-700 hover:bg-zinc-100 sm:text-sm/5 dark:text-emerald-400 dark:hover:bg-white/10"
            >
              {clearLabel}
            </button>
          )}
          {options.map((opt) => (
            <ListboxOption
              key={opt.value}
              value={opt.value}
              className="group/opt flex cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-zinc-900 transition-colors data-focus:bg-zinc-100 sm:text-sm/5 dark:text-zinc-100 dark:data-focus:bg-white/10"
            >
              <span className="flex size-4 shrink-0 items-center justify-center rounded border border-zinc-950/20 group-data-selected/opt:border-emerald-600 group-data-selected/opt:bg-emerald-600 dark:border-white/25">
                <Check className="size-3 text-white opacity-0 group-data-selected/opt:opacity-100" />
              </span>
              <span className="min-w-0 flex-1 truncate font-medium">{opt.label}</span>
            </ListboxOption>
          ))}
        </ListboxOptions>
      </div>
    </Listbox>
  );
}
