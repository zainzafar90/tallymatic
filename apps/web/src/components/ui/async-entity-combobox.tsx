import { useMemo, useState } from 'react';
import { useDebouncedValue } from '../../app/use-debounced-value';
import {
  useMastersSearch,
  type SearchPartyHit,
  type SearchProductHit,
} from '../../features/masters/masters-search.api';
import { Combobox, type ComboboxOption } from './combobox';

export interface AsyncEntityComboboxProps<T extends { id: string }> {
  id?: string;
  label?: string;
  ariaLabel?: string;
  entityType: 'products' | 'customers' | 'suppliers';
  value: string;
  fallbackOption?: ComboboxOption;
  placeholder?: string;
  compact?: boolean;
  clearable?: boolean;
  disabled?: boolean;
  className?: string;
  createLabel?: string;
  onCreate?: (query: string) => void;
  mapOption: (item: T) => ComboboxOption;
  onSelect: (value: string, item?: T) => void;
}

export function buildAsyncOptions<T extends { id: string }>(
  items: T[],
  value: string,
  pinned: T | null,
  fallbackOption: ComboboxOption | undefined,
  mapOption: (item: T) => ComboboxOption,
): ComboboxOption[] {
  const opts = items.map(mapOption);

  if (!value || opts.some((o) => o.value === value)) {
    return opts;
  }

  const pinnedOption = pinned ? mapOption(pinned) : null;
  const keep = pinnedOption?.value === value ? pinnedOption : null;
  const fallback = fallbackOption?.value === value ? fallbackOption : null;
  const selected = keep ?? fallback;

  return selected ? [selected, ...opts] : opts;
}

export function AsyncEntityCombobox<T extends SearchProductHit | SearchPartyHit>({
  id,
  label,
  ariaLabel,
  entityType,
  value,
  fallbackOption,
  placeholder,
  compact = false,
  clearable = true,
  disabled = false,
  className,
  createLabel,
  onCreate,
  mapOption,
  onSelect,
}: AsyncEntityComboboxProps<T>) {
  const [searchText, setSearchText] = useState('');
  const debounced = useDebouncedValue(searchText, 160);
  const query = useMastersSearch<T>(entityType, debounced, true, 40);
  const [pinned, setPinned] = useState<T | null>(null);
  const term = searchText.trim();
  const pending = term !== debounced.trim() || query.isPlaceholderData || query.isLoading;
  const pinValue = term ? '' : value;

  const { options, itemById } = useMemo(() => {
    const items = query.data?.items ?? [];
    const byId = new Map<string, T>(items.map((it) => [it.id, it]));

    return { options: buildAsyncOptions(items, pinValue, pinned, fallbackOption, mapOption), itemById: byId };
  }, [query.data, mapOption, pinValue, pinned, fallbackOption]);

  return (
    <Combobox
      id={id}
      label={label}
      ariaLabel={ariaLabel}
      value={value}
      options={options}
      totalCount={pending ? undefined : query.data?.total}
      loading={pending}
      serverFiltered
      placeholder={placeholder}
      compact={compact}
      clearable={clearable}
      disabled={disabled}
      className={className}
      createLabel={createLabel}
      onCreate={onCreate}
      onSearchChange={setSearchText}
      onChange={(nextId) => {
        if (!nextId) {
          setPinned(null);
          onSelect('', undefined);

          return;
        }

        const hit = itemById.get(nextId);

        if (hit) {
          setPinned(hit);
        }

        onSelect(nextId, hit);
      }}
    />
  );
}
