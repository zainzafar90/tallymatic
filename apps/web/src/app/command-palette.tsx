import { useMemo, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../components/ui/cn';
import type { SmartModulesDto } from '../features/settings/smart-settings.api';
import {
  getQuickCreateColumns,
  SECTION_LABELS,
  type AppSection,
  type NavigateFn,
  type NavParams,
  type SectionLabel,
} from './nav-items';

export interface CommandPaletteProps {
  isOpen: boolean;
  modules: SmartModulesDto;
  onClose: () => void;
  onNavigate: NavigateFn;
}

interface PaletteEntry {
  key: string;
  section: AppSection;
  params?: NavParams;
  label: string;
  badge: string;
}

/* Zero animation on keyboard-invoked palette per emil-design-eng */
export function CommandPalette({ isOpen, modules, onClose, onNavigate }: CommandPaletteProps) {
  const { t } = useTranslation('nav');
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const allEntries = useMemo<PaletteEntry[]>(() => {
    const createItems: PaletteEntry[] = getQuickCreateColumns(modules).flatMap((col) =>
      col.items.map((item) => ({
        key: `create-${item.labelKey}`,
        section: item.section,
        params: item.params,
        label: t(item.labelKey),
        badge: t('palette.badgeCreate'),
      }))
    );

    const navItems: PaletteEntry[] = (Object.entries(SECTION_LABELS) as Array<[AppSection, SectionLabel]>)
      .filter(([, meta]) => !meta.moduleKey || modules[meta.moduleKey])
      .map(([section, meta]) => ({
        key: `nav-${section}`,
        section,
        label: t('palette.entry', { group: t(meta.groupKey), title: t(meta.titleKey) }),
        badge: t('palette.badgeGoTo'),
      }));

    return [...createItems, ...navItems];
  }, [modules, t]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();

    if (!term) {
      return allEntries;
    }

    return allEntries.filter(
      (entry) => entry.label.toLowerCase().includes(term) || entry.badge.toLowerCase().includes(term)
    );
  }, [allEntries, query]);

  if (!isOpen) {
    return null;
  }

  const safeIndex = filtered.length > 0 ? Math.min(activeIndex, filtered.length - 1) : 0;

  function executeEntry(entry: PaletteEntry) {
    setQuery('');
    setActiveIndex(0);
    onNavigate(entry.section, entry.params);
    onClose();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((idx) => (filtered.length === 0 ? 0 : (idx + 1) % filtered.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((idx) => (filtered.length === 0 ? 0 : (idx - 1 + filtered.length) % filtered.length));
    } else if (e.key === 'Enter' && filtered[safeIndex]) {
      e.preventDefault();
      executeEntry(filtered[safeIndex]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('palette.ariaLabel')}
      className="fixed inset-0 z-50 flex items-start justify-center bg-zinc-950/40 pt-20 dark:bg-black/65"
      onClick={onClose}
    >
      <div
        className="max-h-[70vh] w-full max-w-md overflow-hidden rounded-xl border border-zinc-950/10 bg-white p-3 shadow-2xl dark:border-white/10 dark:bg-zinc-900"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder={t('palette.placeholder')}
          className="mb-2 w-full rounded-lg border border-zinc-950/10 bg-zinc-50 px-3 py-2 text-sm text-zinc-950 outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-zinc-950 dark:text-white"
        />
        <div role="listbox" className="max-h-[52vh] space-y-0.5 overflow-y-auto text-sm">
          {filtered.length === 0 ? (
            <p className="px-3 py-4 text-center text-xs text-zinc-500">{t('palette.empty')}</p>
          ) : (
            filtered.map((entry, idx) => {
              const isHighlighted = idx === safeIndex;

              return (
                <button
                  key={entry.key}
                  type="button"
                  role="option"
                  aria-selected={isHighlighted}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => executeEntry(entry)}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-start text-xs',
                    isHighlighted
                      ? 'bg-emerald-600 font-semibold text-white'
                      : 'text-zinc-900 hover:bg-zinc-950/5 dark:text-zinc-100 dark:hover:bg-white/10'
                  )}
                >
                  <span className="truncate">{entry.label}</span>
                  <span
                    className={cn(
                      'shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase',
                      isHighlighted
                        ? 'bg-white/20 text-white'
                        : 'bg-zinc-100 text-zinc-500 dark:bg-white/10 dark:text-zinc-400'
                    )}
                  >
                    {entry.badge}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
