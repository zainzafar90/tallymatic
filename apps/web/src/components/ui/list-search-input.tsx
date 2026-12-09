import { Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export interface ListSearchInputProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
}

export function ListSearchInput({ value, onChange, placeholder }: ListSearchInputProps) {
  const { t } = useTranslation('ui');
  const label = placeholder ?? t('list.searchPlaceholder');

  return (
    <label className="relative block w-full max-w-xs">
      <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-zinc-400" />
      <input
        type="search"
        value={value}
        aria-label={label}
        placeholder={label}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 w-full rounded-lg border border-zinc-950/10 bg-white ps-8 pe-3 text-xs text-zinc-900 outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-zinc-900/60 dark:text-white"
      />
    </label>
  );
}
