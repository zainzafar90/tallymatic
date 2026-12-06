import {
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
} from '@headlessui/react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { cn } from './cn';

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
}

export interface SelectProps {
  id?: string;
  label?: string;
  value: string;
  options: SelectOption[];
  placeholder?: string;
  className?: string;
  onChange: (value: string) => void;
}

export function Select({
  id,
  label,
  value,
  options,
  placeholder = 'Select...',
  className,
  onChange,
}: SelectProps) {
  const selected = options.find((opt) => opt.value === value);

  const controlNode = (
    <Listbox value={value} onChange={onChange}>
      <div className={cn('relative', className)}>
        <ListboxButton
          id={id}
          className="group relative flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-zinc-950/10 bg-white py-2.5 ps-3.5 pe-9 text-start text-base/6 text-zinc-950 shadow-2xs transition-colors hover:border-zinc-950/20 focus:outline-none data-focus:border-zinc-950 sm:py-1.5 sm:ps-3 sm:text-sm/6 dark:border-white/10 dark:bg-white/5 dark:text-white dark:hover:border-white/20 dark:data-focus:border-white/40"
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
              <span className="truncate text-zinc-400">{placeholder}</span>
            )}
          </span>
          <span className="pointer-events-none absolute inset-y-0 end-0 flex items-center pe-2.5">
            <ChevronsUpDown className="size-4 text-zinc-400 transition-colors group-hover:text-zinc-600 dark:text-zinc-500 dark:group-hover:text-zinc-300" />
          </span>
        </ListboxButton>

        <ListboxOptions
          transition
          anchor={{ to: 'bottom start', gap: 6, padding: 12 }}
          className="z-[60] max-h-64 min-w-[var(--button-width)] max-w-[calc(100vw-2rem)] origin-top overflow-y-auto rounded-xl bg-white/95 p-1 shadow-lg ring-1 ring-zinc-950/10 backdrop-blur-xl transition-[transform,opacity] duration-150 ease-out focus:outline-none data-closed:scale-95 data-closed:opacity-0 dark:bg-zinc-800/95 dark:ring-white/10"
        >
          {options.map((opt) => (
            <ListboxOption
              key={opt.value}
              value={opt.value}
              className="group/opt flex cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-2 text-base/6 text-zinc-950 transition-colors data-focus:bg-zinc-950 data-focus:text-white sm:py-1.5 sm:text-sm/6 dark:text-white dark:data-focus:bg-white dark:data-focus:text-zinc-950"
            >
              <Check className="size-4 shrink-0 opacity-0 group-data-selected/opt:opacity-100" />
              <span className="min-w-0 flex-1 truncate font-medium">{opt.label}</span>
              {opt.description && (
                <span className="shrink-0 font-mono-num text-xs text-zinc-500 group-data-focus/opt:text-zinc-300 dark:text-zinc-400 dark:group-data-focus/opt:text-zinc-600">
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
