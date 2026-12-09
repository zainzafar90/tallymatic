import { useState } from 'react';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { useMastersSearch, type SearchPartyHit } from '../../features/masters/masters-search.api';
import { cn } from './cn';
import { summarizeSelection } from './multi-select';
import type { SelectOption } from './select';

export interface AsyncMultiSelectProps {
  ariaLabel: string;
  entityType: 'customers' | 'suppliers';
  value: SelectOption[];
  allLabel: string;
  searchPlaceholder: string;
  countLabel: (count: number) => string;
  clearLabel: string;
  className?: string;
  mapOption: (item: SearchPartyHit) => SelectOption;
  onChange: (value: SelectOption[]) => void;
}

export function toggleOption(value: SelectOption[], option: SelectOption): SelectOption[] {
  return value.some((v) => v.value === option.value) ? value.filter((v) => v.value !== option.value) : [...value, option];
}

export function AsyncMultiSelect({
  ariaLabel, entityType, value, allLabel, searchPlaceholder, countLabel, clearLabel, className, mapOption, onChange,
}: AsyncMultiSelectProps) {
  const [searchText, setSearchText] = useState('');
  const debounced = useDebouncedValue(searchText, 160);
  const query = useMastersSearch<SearchPartyHit>(entityType, debounced, true, 40);
  const picked = new Set(value.map((v) => v.value));
  const found = (query.data?.items ?? []).map(mapOption).filter((opt) => !picked.has(opt.value));
  const rows = debounced ? found : [...value, ...found];
  const summary = summarizeSelection(value.map((v) => v.value), value, allLabel, countLabel);

  return (
    <Popover className={cn('relative', className)}>
      <PopoverButton
        aria-label={ariaLabel}
        className="group relative flex w-full cursor-pointer items-center gap-2 rounded-lg border border-zinc-950/10 bg-white py-2.5 ps-3.5 pe-9 text-start text-base/6 text-zinc-950 shadow-2xs hover:border-zinc-950/20 focus:outline-none data-focus:border-zinc-950 sm:py-1.5 sm:ps-3 sm:text-sm/6 dark:border-white/10 dark:bg-zinc-900/90 dark:text-zinc-100 dark:hover:border-white/20"
      >
        <span className={cn('truncate', value.length === 0 ? 'text-zinc-400' : 'font-medium')}>{summary}</span>
        <ChevronDown className="pointer-events-none absolute end-2.5 size-4 text-zinc-400 transition-transform group-data-open:rotate-180" />
      </PopoverButton>

      <PopoverPanel
        anchor={{ to: 'bottom start', gap: 6, padding: 12 }}
        className="z-[80] w-[var(--button-width)] min-w-96 max-w-[calc(100vw-2rem)] rounded-xl bg-white/95 p-1 shadow-xl ring-1 ring-zinc-950/10 backdrop-blur-xl dark:bg-zinc-900/95 dark:ring-white/15"
      >
        <div className="relative mb-1">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-zinc-400" />
          <input
            autoFocus
            value={searchText}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            onChange={(e) => setSearchText(e.target.value)}
            className="w-full rounded-lg bg-zinc-100 py-1.5 ps-8 pe-2.5 text-sm text-zinc-950 outline-none placeholder:text-zinc-400 dark:bg-white/5 dark:text-white"
          />
        </div>
        {value.length > 0 && (
          <button type="button" onClick={() => onChange([])} className="w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-start text-sm font-medium text-emerald-700 hover:bg-zinc-100 dark:text-emerald-400 dark:hover:bg-white/10">
            {clearLabel}
          </button>
        )}
        <ul className="max-h-72 overflow-y-auto">
          {rows.map((opt) => {
            const isOn = picked.has(opt.value);

            return (
              <li key={opt.value}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isOn}
                  onClick={() => onChange(toggleOption(value, opt))}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-sm text-zinc-900 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-white/10"
                >
                  <span className={cn('flex size-4 shrink-0 items-center justify-center rounded border', isOn ? 'border-emerald-600 bg-emerald-600' : 'border-zinc-950/20 dark:border-white/25')}>
                    {isOn && <Check className="size-3 text-white" />}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium">{opt.label}</span>
                  {opt.description && <span className="shrink-0 font-mono-num text-xs text-zinc-500">{opt.description}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </PopoverPanel>
    </Popover>
  );
}
