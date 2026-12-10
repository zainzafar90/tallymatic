import {
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
} from '@headlessui/react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, X } from 'lucide-react';
import { cn } from './cn';
import { Combobox } from './combobox';

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
  keywords?: string;
}

export interface SelectProps {
  id?: string;
  label?: string;
  ariaLabel?: string;
  value: string;
  options: SelectOption[];
  placeholder?: string;
  compact?: boolean;
  inline?: boolean;
  searchable?: boolean;
  clearable?: boolean;
  disabled?: boolean;
  className?: string;
  onChange: (value: string) => void;
}

const AUTO_SEARCH_THRESHOLD = 10;

export function Select({
  id,
  label,
  ariaLabel,
  value,
  options,
  placeholder,
  compact = false,
  inline = false,
  searchable,
  clearable,
  disabled = false,
  className,
  onChange,
}: SelectProps) {
  const { t } = useTranslation('ui');
  const resolvedPlaceholder = placeholder ?? t('select.placeholder');
  const canClear = clearable ?? options.some((opt) => opt.value === '');
  const useSearch = searchable === true || (searchable !== false && !inline && options.length > AUTO_SEARCH_THRESHOLD);

  if (useSearch) {
    return (
      <Combobox
        id={id}
        label={label}
        ariaLabel={ariaLabel}
        value={value}
        options={options}
        placeholder={placeholder}
        compact={compact}
        clearable={canClear}
        disabled={disabled}
        className={className}
        onChange={onChange}
      />
    );
  }

  const selected = options.find((opt) => opt.value === value);
  const showClear = canClear && !disabled && Boolean(value);
  let triggerSize = compact
    ? 'h-9 py-1 ps-2.5 pe-7 text-xs font-medium sm:h-8'
    : 'py-2.5 ps-3.5 pe-9 text-base/6 sm:py-1.5 sm:ps-3 sm:text-sm/6';

  if (showClear) {
    triggerSize = compact
      ? 'h-9 py-1 ps-2.5 pe-12 text-xs font-medium sm:h-8'
      : 'py-2.5 ps-3.5 pe-14 text-base/6 sm:py-1.5 sm:ps-3 sm:text-sm/6';
  }

  const controlNode = (
    <Listbox value={value} disabled={disabled} onChange={onChange}>
      <div className={cn('relative', className)}>
        <ListboxButton
          id={id}
          aria-label={ariaLabel ?? label ?? resolvedPlaceholder}
          className={cn(
            'group relative flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-zinc-950/10 bg-white text-start text-zinc-950 shadow-2xs transition-colors hover:border-zinc-950/20 focus:outline-none data-focus:border-zinc-950 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:bg-zinc-900/90 dark:text-zinc-100 dark:hover:border-white/20 dark:data-focus:border-white/40',
            triggerSize
          )}
        >
          <span className="flex min-w-0 flex-1 items-baseline gap-2 truncate">
            {selected ? (
              <>
                <span className="truncate font-medium">{selected.label}</span>
                {selected.description && (
                  <span className="truncate font-mono-num text-xs text-zinc-500 dark:text-zinc-400">
                    {selected.description}
                  </span>
                )}
              </>
            ) : (
              <span className="truncate text-zinc-400">{resolvedPlaceholder}</span>
            )}
          </span>
          <span
            className={cn(
              'pointer-events-none absolute inset-y-0 end-0 flex items-center',
              compact ? 'pe-2' : 'pe-2.5'
            )}
          >
            <ChevronDown
              className={cn(
                'text-zinc-400 transition-transform duration-150 group-hover:text-zinc-600 group-data-open:rotate-180 dark:text-zinc-500 dark:group-hover:text-zinc-300',
                compact ? 'size-3.5' : 'size-4'
              )}
            />
          </span>
        </ListboxButton>

        {showClear && (
          <button
            type="button"
            aria-label={t('select.clear')}
            onClick={(e) => {
              e.stopPropagation();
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

        <ListboxOptions
          transition
          anchor={inline ? undefined : { to: 'bottom start', gap: 6, padding: 12 }}
          className={cn(
            'max-h-60 origin-top overflow-y-auto rounded-xl bg-white/95 p-1 shadow-xl ring-1 ring-zinc-950/10 backdrop-blur-xl transition-[transform,opacity] duration-150 ease-out focus:outline-none data-closed:scale-95 data-closed:opacity-0 dark:bg-zinc-900/95 dark:ring-white/15',
            inline
              ? 'absolute start-0 top-full z-30 mt-1.5 min-w-full'
              : 'z-[80] min-w-[var(--button-width)] max-w-[calc(100vw-2rem)]'
          )}
        >
          {options.map((opt) => (
            <ListboxOption
              key={opt.value}
              value={opt.value}
              className="group/opt flex cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-zinc-900 transition-colors data-focus:bg-zinc-100 data-focus:text-zinc-950 sm:text-sm/5 dark:text-zinc-100 dark:data-focus:bg-white/10 dark:data-focus:text-white"
            >
              <Check className="size-3.5 shrink-0 text-emerald-600 opacity-0 group-data-selected/opt:opacity-100 dark:text-emerald-400" />
              <span className="min-w-0 flex-1 truncate font-medium">{opt.label}</span>
              {opt.description && (
                <span className="shrink-0 font-mono-num text-xs text-zinc-500 dark:text-zinc-400">
                  {opt.description}
                </span>
              )}
            </ListboxOption>
          ))}
        </ListboxOptions>
      </div>
    </Listbox>
  );

  if (!label) {
    return controlNode;
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className="block text-sm/6 font-medium text-zinc-950 sm:text-xs/5 dark:text-zinc-200"
      >
        {label}
      </label>
      {controlNode}
    </div>
  );
}
