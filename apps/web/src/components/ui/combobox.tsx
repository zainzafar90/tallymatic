import { useId, useMemo, useState } from 'react';
import {
  Combobox as HeadlessCombobox,
  ComboboxButton,
  ComboboxInput,
  ComboboxOption as HeadlessComboboxOption,
  ComboboxOptions,
} from '@headlessui/react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { cn } from './cn';
import { filterComboboxOptions, type ComboboxOption } from './combobox-filter';

export type { ComboboxOption } from './combobox-filter';

export interface ComboboxProps {
  id?: string;
  label?: string;
  ariaLabel?: string;
  value: string;
  options: ComboboxOption[];
  placeholder?: string;
  compact?: boolean;
  className?: string;
  onChange: (value: string) => void;
}

const MAX_VISIBLE_OPTIONS = 80;

export function Combobox({
  id,
  label,
  ariaLabel,
  value,
  options,
  placeholder = 'Type to search...',
  compact = false,
  className,
  onChange,
}: ComboboxProps) {
  const fallbackId = useId();
  const inputId = id ?? fallbackId;
  const [query, setQuery] = useState('');
  const selected = useMemo(() => options.find((opt) => opt.value === value) ?? null, [options, value]);
  const { visible, totalMatches } = useMemo(
    () => filterComboboxOptions(options, query, MAX_VISIBLE_OPTIONS),
    [options, query]
  );

  const inputPad = compact ? 'h-8 py-1 ps-2.5 pe-8 text-xs' : 'py-2.5 ps-3.5 pe-9 text-base/6 sm:py-1.5 sm:ps-3 sm:text-sm/6';

  const control = (
    <HeadlessCombobox
      immediate
      value={value}
      onChange={(next) => {
        if (next !== null) {
          onChange(next);
        }
      }}
      onClose={() => setQuery('')}
    >
      {({ open }) => (
        <div className={cn('relative', className)}>
          <ComboboxInput
            id={inputId}
            aria-label={ariaLabel ?? label ?? placeholder}
            displayValue={() => (selected ? selected.label : '')}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              /* Prevent accidental enclosing form submit when pressing Enter on a closed combobox */
              if (e.key === 'Enter' && !open) {
                e.preventDefault();
              }
            }}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={placeholder}
            className={cn(
              'w-full rounded-lg border border-zinc-950/10 bg-white text-zinc-950 shadow-2xs transition-colors placeholder:text-zinc-400 hover:border-zinc-950/20 focus:border-emerald-500 focus:outline-none dark:border-white/10 dark:bg-zinc-950 dark:text-white dark:hover:border-white/20',
              inputPad
            )}
          />
          <ComboboxButton
            aria-label="Toggle options"
            className="absolute inset-y-0 end-0 flex cursor-pointer items-center pe-2.5 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
          >
            <ChevronsUpDown className="size-4" />
          </ComboboxButton>

          <ComboboxOptions
            anchor={{ to: 'bottom start', gap: 6, padding: 12 }}
            className="z-[60] max-h-64 min-w-[var(--input-width)] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl bg-white/95 p-1 shadow-lg ring-1 ring-zinc-950/10 backdrop-blur-xl empty:invisible focus:outline-none dark:bg-zinc-800/95 dark:ring-white/10"
          >
            {visible.length === 0 ? (
              <div className="px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400">No matches found.</div>
            ) : (
              visible.map((opt) => (
                <HeadlessComboboxOption
                  key={opt.value}
                  value={opt.value}
                  className="group/opt flex cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-zinc-950 transition-colors data-focus:bg-zinc-950 data-focus:text-white sm:text-sm/6 dark:text-white dark:data-focus:bg-white dark:data-focus:text-zinc-950"
                >
                  <Check className="size-3.5 shrink-0 opacity-0 group-data-selected/opt:opacity-100" />
                  <span className="min-w-0 flex-1 truncate font-medium">{opt.label}</span>
                  {opt.description && (
                    <span className="shrink-0 font-mono-num text-[11px] text-zinc-500 group-data-focus/opt:text-zinc-300 dark:text-zinc-400 dark:group-data-focus/opt:text-zinc-600">
                      {opt.description}
                    </span>
                  )}
                </HeadlessComboboxOption>
              ))
            )}
            {totalMatches > MAX_VISIBLE_OPTIONS && (
              <div className="border-t border-zinc-950/10 px-2.5 py-1.5 text-[11px] text-zinc-500 dark:border-white/10 dark:text-zinc-400">
                Showing {MAX_VISIBLE_OPTIONS} of {totalMatches} — keep typing to narrow
              </div>
            )}
          </ComboboxOptions>
        </div>
      )}
    </HeadlessCombobox>
  );

  if (!label) {
    return control;
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="block text-sm/6 font-medium text-zinc-950 sm:text-xs/5 dark:text-zinc-200">
        {label}
      </label>
      {control}
    </div>
  );
}
