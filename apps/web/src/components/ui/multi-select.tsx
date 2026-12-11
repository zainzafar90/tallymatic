import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Search } from 'lucide-react';
import { cn } from './cn';
import { filterComboboxOptions } from './combobox-filter';
import type { SelectOption } from './select';

export interface MultiSelectProps {
  ariaLabel: string;
  value: string[];
  options: SelectOption[];
  allLabel: string;
  countLabel: (count: number) => string;
  clearLabel: string;
  searchPlaceholder?: string;
  className?: string;
  onChange: (value: string[]) => void;
}

const MAX_VISIBLE_OPTIONS = 200;

export function summarizeSelection(value: string[], options: SelectOption[], allLabel: string, countLabel: (count: number) => string): string {
  if (value.length === 0) {
    return allLabel;
  }

  if (value.length === 1) {
    return options.find((opt) => opt.value === value[0])?.label ?? allLabel;
  }

  return countLabel(value.length);
}

export function toggleValue(value: string[], next: string): string[] {
  return value.includes(next) ? value.filter((v) => v !== next) : [...value, next];
}

export function stepActiveIndex(index: number, count: number, delta: number): number {
  if (count === 0) {
    return 0;
  }

  return (index + delta + count) % count;
}

export function MultiSelect(props: MultiSelectProps) {
  const { ariaLabel, value, options, allLabel, countLabel, className } = props;
  const summary = summarizeSelection(value, options, allLabel, countLabel);

  return (
    <Popover className={cn('relative', className)}>
      <PopoverButton
        aria-label={ariaLabel}
        className="group relative flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-zinc-950/10 bg-white py-2.5 ps-3.5 pe-9 text-start text-base/6 text-zinc-950 shadow-2xs transition-colors hover:border-zinc-950/20 focus:outline-none data-focus:border-zinc-950 sm:py-1.5 sm:ps-3 sm:text-sm/6 dark:border-white/10 dark:bg-zinc-900/90 dark:text-zinc-100 dark:hover:border-white/20 dark:data-focus:border-white/40"
      >
        <span className="truncate font-medium">{summary}</span>
        <span className="pointer-events-none absolute inset-y-0 end-0 flex items-center pe-2.5">
          <ChevronDown className="size-4 text-zinc-400 transition-transform duration-150 group-data-open:rotate-180 dark:text-zinc-500" />
        </span>
      </PopoverButton>

      <PopoverPanel
        transition
        anchor={{ to: 'bottom start', gap: 6, padding: 12 }}
        className="z-[80] flex max-h-[min(22rem,var(--anchor-max-height))] w-80 min-w-[var(--button-width)] max-w-[calc(100vw-2rem)] origin-top flex-col rounded-xl bg-white/95 p-1 shadow-xl ring-1 ring-zinc-950/10 backdrop-blur-xl transition-[transform,opacity] duration-150 ease-out data-closed:scale-95 data-closed:opacity-0 dark:bg-zinc-900/95 dark:ring-white/15"
      >
        {({ open }) => <MultiSelectPanelBody {...props} isOpen={open} />}
      </PopoverPanel>
    </Popover>
  );
}

function MultiSelectPanelBody({ ariaLabel, value, options, clearLabel, searchPlaceholder, isOpen, onChange }: MultiSelectProps & { isOpen: boolean }) {
  const { t } = useTranslation('ui');
  const listId = useId();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const { visible } = filterComboboxOptions(options, query, MAX_VISIBLE_OPTIONS);
  const placeholder = searchPlaceholder ?? t('combobox.placeholder');
  const activeId = visible[activeIndex] ? `${listId}-${activeIndex}` : undefined;

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((idx) => stepActiveIndex(idx, visible.length, event.key === 'ArrowDown' ? 1 : -1));

      return;
    }

    const active = visible[activeIndex];

    if (event.key === 'Enter' && active) {
      event.preventDefault();
      onChange(toggleValue(value, active.value));
    }
  }

  return (
    <>
      <div className="relative mb-1 shrink-0">
        <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-zinc-400" />
        <input
          ref={inputRef}
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={activeId}
          value={query}
          placeholder={placeholder}
          aria-label={placeholder}
          onKeyDown={handleKeyDown}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          className="w-full rounded-lg bg-zinc-100 py-1.5 ps-8 pe-2.5 text-sm text-zinc-950 outline-none placeholder:text-zinc-400 dark:bg-white/5 dark:text-white"
        />
      </div>
      {value.length > 0 && (
        <button
          type="button"
          onClick={() => {
            onChange([]);
            inputRef.current?.focus();
          }}
          className="mb-1 w-full shrink-0 cursor-pointer rounded-lg px-2.5 py-1.5 text-start text-xs font-medium text-emerald-700 hover:bg-zinc-100 sm:text-sm/5 dark:text-emerald-400 dark:hover:bg-white/10"
        >
          {clearLabel}
        </button>
      )}
      <ul id={listId} role="listbox" data-open={isOpen ? '' : undefined} aria-multiselectable="true" aria-label={ariaLabel} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {visible.length === 0 && (
          <li className="px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400">{t('combobox.noMatches', { query: query.trim() })}</li>
        )}
        {visible.map((opt, idx) => {
          const isOn = value.includes(opt.value);
          const isActive = idx === activeIndex;

          return (
            <li
              key={opt.value}
              id={`${listId}-${idx}`}
              role="option"
              aria-selected={isOn}
              ref={(el) => {
                if (isActive) {
                  el?.scrollIntoView({ block: 'nearest' });
                }
              }}
              onMouseEnter={() => setActiveIndex(idx)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onChange(toggleValue(value, opt.value))}
              className={cn(
                'flex cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-zinc-900 sm:text-sm/5 dark:text-zinc-100',
                isActive && 'bg-zinc-100 dark:bg-white/10'
              )}
            >
              <span className={cn('flex size-4 shrink-0 items-center justify-center rounded border', isOn ? 'border-emerald-600 bg-emerald-600' : 'border-zinc-950/20 dark:border-white/25')}>
                {isOn && <Check className="size-3 text-white" />}
              </span>
              <span className="min-w-0 flex-1 truncate font-medium">{opt.label}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}
