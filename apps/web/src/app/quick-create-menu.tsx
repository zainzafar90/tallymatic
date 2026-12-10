import { useEffect, useRef } from 'react';
import { Plus } from 'lucide-react';
import type { SmartModulesDto } from '../features/settings/smart-settings.api';
import { useSessionQuery } from '../features/auth/auth.queries';
import { useTranslation } from 'react-i18next';
import { getQuickCreateColumns, type NavigateFn } from './nav-items';
import { prefetchSection } from './section-loaders';

export interface QuickCreateMenuProps {
  isOpen: boolean;
  modules: SmartModulesDto;
  onToggle: () => void;
  onClose: () => void;
  onNavigate: NavigateFn;
}

export function QuickCreateMenu({ isOpen, modules, onToggle, onClose, onNavigate }: QuickCreateMenuProps) {
  const { t } = useTranslation('nav');
  const { data: session } = useSessionQuery();
  const wrapRef = useRef<HTMLDivElement>(null);
  const columns = getQuickCreateColumns(modules, session);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    function handleClick(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        onClose();
      }
    }

    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }

    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);

    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [isOpen, onClose]);

  if (columns.length === 0) {
    return null;
  }

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        aria-label={t('quickCreate.ariaLabel')}
        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white shadow-2xs transition hover:bg-emerald-500"
      >
        <Plus className="size-3.5" />
        <span>{t('quickCreate.trigger')}</span>
      </button>

      {isOpen && (
        <div
          role="menu"
          className="absolute end-0 top-10 z-40 w-[min(92vw,38rem)] rounded-xl border border-zinc-950/10 bg-white p-4 shadow-xl ring-1 ring-zinc-950/5 dark:border-white/10 dark:bg-zinc-900 dark:ring-white/10"
        >
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {columns.map((col) => (
              <div key={col.headingKey} className="space-y-1">
                <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  {t(col.headingKey)}
                </p>
                {col.items.map((item) => (
                  <button
                    key={item.labelKey}
                    type="button"
                    role="menuitem"
                    onMouseEnter={() => prefetchSection(item.section)}
                    onFocus={() => prefetchSection(item.section)}
                    onClick={() => {
                      onNavigate(item.section, item.params);
                      onClose();
                    }}
                    className="block w-full cursor-pointer rounded-md px-2 py-1.5 text-start text-xs font-medium text-zinc-700 hover:bg-zinc-950/5 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    {t(item.labelKey)}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
