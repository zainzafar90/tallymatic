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
  disabled?: boolean;
  className?: string;
  mapOption: (item: T) => ComboboxOption;
  onSelect: (value: string, item?: T) => void;
}

export function AsyncEntityCombobox<T extends SearchProductHit | SearchPartyHit>({
  id,
  label,
  ariaLabel,
  entityType,
  value,
  fallbackOption,
  placeholder = 'Type to search...',
  compact = false,
  disabled = false,
  className,
  mapOption,
  onSelect,
}: AsyncEntityComboboxProps<T>) {
  const [searchText, setSearchText] = useState('');
  const debounced = useDebouncedValue(searchText, 160);
  const query = useMastersSearch<T>(entityType, debounced, true, 40);
  const [pinned, setPinned] = useState<ComboboxOption | null>(null);

  const { options, itemById } = useMemo(() => {
    const items = query.data?.items ?? [];
    const byId = new Map<string, T>(items.map((it) => [it.id, it]));
    const opts = items.map(mapOption);
    const hasSelected = Boolean(value) && opts.some((o) => o.value === value);

    if (value && !hasSelected) {
      const keep = (pinned?.value === value ? pinned : null) ?? (fallbackOption?.value === value ? fallbackOption : null);

      if (keep) {
        opts.unshift(keep);
      }
    }

    return { options: opts, itemById: byId };
  }, [query.data, mapOption, value, pinned, fallbackOption]);

  return (
    <Combobox
      id={id}
      label={label}
      ariaLabel={ariaLabel}
      value={value}
      options={options}
      totalCount={query.data?.total}
      loading={query.isFetching && options.length === 0}
      serverFiltered
      placeholder={placeholder}
      compact={compact}
      disabled={disabled}
      className={className}
      onSearchChange={setSearchText}
      onChange={(nextId) => {
        const hit = itemById.get(nextId);

        if (hit) {
          setPinned(mapOption(hit));
        }

        onSelect(nextId, hit);
      }}
    />
  );
}
