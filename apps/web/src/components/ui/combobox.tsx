import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Combobox as HeadlessCombobox, ComboboxButton, ComboboxInput, ComboboxOption as HeadlessComboboxOption, ComboboxOptions } from '@headlessui/react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Plus, Search, X } from 'lucide-react';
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
  clearable?: boolean;
  disabled?: boolean;
  loading?: boolean;
  totalCount?: number;
  serverFiltered?: boolean;
  className?: string;
  createLabel?: string;
  onCreate?: (query: string) => void;
  onSearchChange?: (query: string) => void;
  onChange: (value: string) => void;
}

const MAX_VISIBLE_OPTIONS = 80;

export function Combobox({
  id, label, ariaLabel, value, options, placeholder, compact = false, clearable = true,
  disabled = false, loading = false, totalCount, serverFiltered = false, className,
  createLabel, onCreate, onSearchChange, onChange,
}: ComboboxProps) {
  const { t } = useTranslation(['ui', 'common']);
  const resolvedPlaceholder = placeholder ?? t('combobox.placeholder');
  const fallbackId = useId();
  const inputId = id ?? fallbackId;
  const tabCommitBlockedRef = useRef(false);
  const refocusGuardRef = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const selected = useMemo(() => options.find((opt) => opt.value === value) ?? null, [options, value]);
  const { visible, totalMatches } = useMemo(() => {
    if (serverFiltered) {
      return { visible: options.slice(0, MAX_VISIBLE_OPTIONS), totalMatches: totalCount ?? options.length };
    }

    return filterComboboxOptions(options, query, MAX_VISIBLE_OPTIONS, value);
  }, [options, query, value, serverFiltered, totalCount]);

  const selectedLabel = selected?.label ?? '';

  useEffect(() => {
    const input = inputRef.current;

    /* Headless skips sync after any input keydown */
    if (input && input !== document.activeElement) {
      input.value = selectedLabel;
    }
  }, [selectedLabel]);

  const showClear = clearable && !disabled && Boolean(value);
  const compactPad = showClear ? 'h-8 py-1 ps-7 pe-12 text-xs font-medium' : 'h-8 py-1 ps-7 pe-7 text-xs font-medium';
  const regularPad = showClear ? 'py-2.5 ps-9 pe-14 text-base/6 sm:py-1.5 sm:ps-8 sm:text-sm/6' : 'py-2.5 ps-9 pe-9 text-base/6 sm:py-1.5 sm:ps-8 sm:text-sm/6';
  const inputPad = compact ? compactPad : regularPad;

  const control = (
    <HeadlessCombobox
      immediate
      disabled={disabled}
      value={value}
      onChange={(next) => {
        if (tabCommitBlockedRef.current || next === null) {
          return;
        }

        refocusGuardRef.current = true;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            refocusGuardRef.current = false;
          });
        });
        onChange(next);
      }}
      onClose={() => {
        setQuery('');
        onSearchChange?.('');
      }}
    >
      {({ open }) => (
        <div className={cn('relative', className)}>
          <Search className={cn('pointer-events-none absolute top-1/2 -translate-y-1/2 text-zinc-400 dark:text-zinc-500', compact ? 'start-2 size-3.5' : 'start-2.5 size-4 sm:size-3.5')} />
          <ComboboxInput
            ref={inputRef}
            id={inputId}
            aria-label={ariaLabel ?? label ?? resolvedPlaceholder}
            displayValue={() => (selected ? selected.label : '')}
            onPointerDown={() => {
              refocusGuardRef.current = false;
            }}
            onFocus={(e) => {
              /* Block Headless UI delayed rAF focus-steal after pick */
              if (refocusGuardRef.current && e.relatedTarget instanceof HTMLElement && e.relatedTarget !== e.currentTarget) {
                e.preventDefault();
                refocusGuardRef.current = false;
                e.relatedTarget.focus({ preventScroll: true });

                return;
              }

              e.currentTarget.select();
            }}
            onKeyDown={(e) => {
              /* Prevent Tab auto-commit and accidental Enter submit */
              if (e.key === 'Tab' && open) {
                tabCommitBlockedRef.current = true;
                queueMicrotask(() => {
                  tabCommitBlockedRef.current = false;
                });
              }

              if (e.key === 'Enter' && !open) {
                e.preventDefault();
              }
            }}
            onChange={(e) => {
              const next = e.target.value;

              setQuery(next);
              onSearchChange?.(next);
            }}
            placeholder={resolvedPlaceholder}
            className={cn(
              'w-full rounded-lg border border-zinc-950/10 bg-white text-zinc-950 shadow-2xs transition-colors placeholder:text-zinc-400 hover:border-zinc-950/20 focus:border-emerald-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:bg-zinc-900/90 dark:text-zinc-100 dark:hover:border-white/20',
              inputPad
            )}
          />
          {showClear && (
            <button
              type="button"
              aria-label={t('combobox.clear')}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                setQuery('');
                onSearchChange?.('');
                onChange('');
              }}
              className={cn(
                'absolute top-1/2 inline-flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/10 dark:hover:text-zinc-200',
                compact ? 'end-6' : 'end-8'
              )}
            >
              <X className="size-3" />
            </button>
          )}
          <ComboboxButton
            aria-label={t('combobox.toggleOptions')}
            className={cn('group absolute inset-y-0 end-0 flex cursor-pointer items-center text-zinc-400 hover:text-zinc-600 dark:text-zinc-500 dark:hover:text-zinc-300', compact ? 'pe-2' : 'pe-2.5')}
          >
            <ChevronDown className={cn('transition-transform duration-150', open && 'rotate-180', compact ? 'size-3.5' : 'size-4')} />
          </ComboboxButton>

          <ComboboxOptions
            modal={false}
            anchor={{ to: 'bottom start', gap: 6, padding: 12 }}
            className="z-[80] max-h-64 min-w-[var(--input-width)] max-w-[calc(100vw-2rem)] origin-top overflow-y-auto rounded-xl bg-white/95 p-1 shadow-xl ring-1 ring-zinc-950/10 backdrop-blur-xl empty:invisible focus:outline-none dark:bg-zinc-900/95 dark:ring-white/15"
          >
            {loading && <div className="px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400">{t('common:states.searching')}</div>}
            {!loading && visible.length === 0 && (
              <div className="px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400">{t('combobox.noMatches', { query: query.trim() })}</div>
            )}
            {!loading && visible.length > 0 && visible.map((opt) => (
              <HeadlessComboboxOption
                key={opt.value}
                value={opt.value}
                className="group/opt flex cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-zinc-900 transition-colors data-focus:bg-zinc-100 data-focus:text-zinc-950 sm:text-sm/5 dark:text-zinc-100 dark:data-focus:bg-white/10 dark:data-focus:text-white"
              >
                <Check className="size-3.5 shrink-0 text-emerald-600 opacity-0 group-data-selected/opt:opacity-100 dark:text-emerald-400" />
                <span className="min-w-0 flex-1 truncate font-medium">{opt.label}</span>
                {opt.description && <span className="shrink-0 font-mono-num text-[11px] text-zinc-500 dark:text-zinc-400">{opt.description}</span>}
              </HeadlessComboboxOption>
            ))}
            {onCreate && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onCreate(query.trim())}
                className="mt-1 flex w-full cursor-pointer items-center gap-2 rounded-lg border-t border-zinc-950/10 px-2.5 py-2 text-start text-xs font-semibold text-emerald-700 hover:bg-zinc-100 dark:border-white/10 dark:text-emerald-400 dark:hover:bg-white/10"
              >
                <Plus className="size-3.5 shrink-0" />
                {createLabel}
              </button>
            )}
            {totalMatches > MAX_VISIBLE_OPTIONS && (
              <div className="border-t border-zinc-950/10 px-2.5 py-1.5 text-[11px] text-zinc-500 dark:border-white/10 dark:text-zinc-400">
                {t('combobox.showingLimit', { shown: MAX_VISIBLE_OPTIONS, total: totalMatches.toLocaleString() })}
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
      <label htmlFor={inputId} className="block text-sm/6 font-medium text-zinc-950 sm:text-xs/5 dark:text-zinc-200">{label}</label>
      {control}
    </div>
  );
}
