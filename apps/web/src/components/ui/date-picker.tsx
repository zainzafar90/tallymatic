import { lazy, Suspense, useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { CalendarDays, X } from 'lucide-react';
import { DEFAULT_DISPLAY_DATE_FORMAT, formatDisplayDate } from '../../app/format-date';
import { useSmartSettings } from '../../features/settings/smart-settings.queries';
import { cn } from './cn';
import { parseIsoDate, toIsoDate } from './date-picker-utils';

const LazyCalendar = lazy(() => import('./calendar').then((m) => ({ default: m.Calendar })));

export interface DatePickerProps {
  id?: string;
  label?: string;
  ariaLabel?: string;
  value: string;
  min?: string;
  max?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
  onChange: (isoDate: string) => void;
}

export function DatePicker({
  id,
  label,
  ariaLabel,
  value,
  min,
  max,
  placeholder,
  required = false,
  disabled = false,
  compact = false,
  className,
  onChange,
}: DatePickerProps) {
  const { t } = useTranslation('ui');
  const resolvedPlaceholder = placeholder ?? t('datePicker.placeholder');
  const fallbackId = useId();
  const controlId = id ?? fallbackId;
  const smartQuery = useSmartSettings();
  const dateFormat = smartQuery.data?.preferences.dateFormat ?? DEFAULT_DISPLAY_DATE_FORMAT;
  const selected = useMemo(() => parseIsoDate(value), [value]);
  const minDate = useMemo(() => (min ? parseIsoDate(min) : undefined), [min]);
  const maxDate = useMemo(() => (max ? parseIsoDate(max) : undefined), [max]);
  const displayLabel = selected ? formatDisplayDate(toIsoDate(selected), dateFormat) : '';
  const triggerSize = compact
    ? 'h-8 py-1 ps-2.5 pe-2.5 text-xs'
    : 'py-2.5 ps-3 pe-3 text-base/6 sm:py-1.5 sm:text-sm/6';

  const control = (
    <Popover className={cn('relative', className)}>
      {({ close }) => (
        <>
          <div className="relative flex items-center">
            {required && (
              <input
                type="text"
                tabIndex={-1}
                aria-hidden="true"
                required
                value={selected ? value : ''}
                onChange={() => undefined}
                className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
              />
            )}
            <PopoverButton
              id={controlId}
              disabled={disabled}
              aria-label={ariaLabel ?? label ?? resolvedPlaceholder}
              className={cn(
                'group flex w-full cursor-pointer items-center gap-2 rounded-lg border border-zinc-950/10 bg-white text-start shadow-2xs transition-colors hover:border-zinc-950/20 focus:outline-none data-focus:border-zinc-950 data-open:border-zinc-950 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:bg-zinc-900/90 dark:hover:border-white/20 dark:data-focus:border-white/40 dark:data-open:border-white/40',
                triggerSize,
                !required && selected && 'pe-7'
              )}
            >
              <CalendarDays
                className={cn(
                  'shrink-0 text-zinc-400 transition-colors group-hover:text-zinc-600 group-data-open:text-emerald-600 dark:text-zinc-500 dark:group-hover:text-zinc-300 dark:group-data-open:text-emerald-400',
                  compact ? 'size-3.5' : 'size-4'
                )}
              />
              {displayLabel ? (
                <span className="font-mono-num min-w-0 flex-1 truncate font-medium text-zinc-950 dark:text-zinc-100">
                  {displayLabel}
                </span>
              ) : (
                <span className="min-w-0 flex-1 truncate text-zinc-400 dark:text-zinc-500">
                  {resolvedPlaceholder}
                </span>
              )}
            </PopoverButton>

            {!required && !disabled && selected && (
              <button
                type="button"
                aria-label={t('datePicker.clearDate')}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange('');
                }}
                className="absolute end-1.5 inline-flex size-5 cursor-pointer items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/10 dark:hover:text-zinc-200"
              >
                <X className="size-3" />
              </button>
            )}
          </div>

          <PopoverPanel
            transition
            anchor={{ to: 'bottom start', gap: 6, padding: 12 }}
            className="z-[80] origin-top rounded-xl bg-white/95 shadow-xl ring-1 ring-zinc-950/10 backdrop-blur-xl transition-[transform,opacity] duration-150 ease-out focus:outline-none data-closed:scale-95 data-closed:opacity-0 dark:bg-zinc-900/95 dark:ring-white/15"
          >
            <Suspense fallback={<div className="h-[312px] w-[276px] p-3 text-xs text-zinc-400">{t('datePicker.loadingCalendar')}</div>}>
              <LazyCalendar
                selected={selected}
                minDate={minDate}
                maxDate={maxDate}
                allowClear={!required}
                onSelect={(day) => {
                  onChange(day ? toIsoDate(day) : '');
                  close();
                }}
              />
            </Suspense>
          </PopoverPanel>
        </>
      )}
    </Popover>
  );

  if (!label) {
    return control;
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={controlId}
        className="block text-sm/6 font-medium text-zinc-950 sm:text-xs/5 dark:text-zinc-200"
      >
        {label}
      </label>
      {control}
    </div>
  );
}
