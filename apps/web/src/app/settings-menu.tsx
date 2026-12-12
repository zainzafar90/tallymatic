import { useEffect, useRef } from 'react';
import { Settings } from 'lucide-react';
import { cn } from '../components/ui/cn';
import { useTranslation } from 'react-i18next';
import { hasAnySessionPermission } from '../features/auth/auth.api';
import { useSessionQuery } from '../features/auth/auth.queries';
import type { AppSection, NavigateFn, NavKey, NavParams } from './nav-items';
import { prefetchSection } from './section-loaders';

interface SettingsMenuItem {
  labelKey: NavKey;
  section: AppSection;
  params?: NavParams;
}

interface SettingsMenuColumn {
  headingKey: NavKey;
  items: SettingsMenuItem[];
}

export const SETTINGS_COLUMNS: SettingsMenuColumn[] = [
  {
    headingKey: 'settingsMenu.headings.chartOfAccounts',
    items: [
      { labelKey: 'settingsMenu.items.journalsLedger', section: 'accounting' },
      { labelKey: 'settingsMenu.items.chartOfAccounts', section: 'accounting-coa' },
      { labelKey: 'settingsMenu.items.bankCashAccounts', section: 'settings', params: { settingsTab: 'bank-accounts' } },
      { labelKey: 'settingsMenu.items.taxesYearEnd', section: 'tax' },
    ],
  },
  {
    headingKey: 'settingsMenu.headings.usersRoles',
    items: [
      { labelKey: 'settingsMenu.items.usersManagement', section: 'settings', params: { settingsTab: 'users-roles' } },
      { labelKey: 'settingsMenu.items.rolesPermissions', section: 'settings', params: { settingsTab: 'users-roles' } },
      { labelKey: 'settingsMenu.items.lockDates', section: 'settings', params: { settingsTab: 'lock-dates' } },
      { labelKey: 'settingsMenu.items.missed', section: 'workforce-recurring' },
      { labelKey: 'settingsMenu.items.activity', section: 'settings', params: { settingsTab: 'activity' } },
    ],
  },
  {
    headingKey: 'settingsMenu.headings.settings',
    items: [
      { labelKey: 'settingsMenu.items.columns', section: 'settings', params: { settingsTab: 'columns' } },
      { labelKey: 'settingsMenu.items.smartSettings', section: 'settings', params: { settingsTab: 'features' } },
      { labelKey: 'settingsMenu.items.businessInfo', section: 'settings', params: { settingsTab: 'business' } },
      { labelKey: 'settingsMenu.items.importPlan', section: 'settings', params: { settingsTab: 'import-plan' } },
      { labelKey: 'settingsMenu.items.warehouses', section: 'warehouses' },
      { labelKey: 'settingsMenu.items.taskCenter', section: 'governance' },
    ],
  },
];

export interface SettingsMenuProps {
  workforce: boolean;
  isOpen: boolean;
  isSettingsActive: boolean;
  onToggle: () => void;
  onClose: () => void;
  onNavigate: NavigateFn;
}

export function SettingsMenu({ workforce, isOpen, isSettingsActive, onToggle, onClose, onNavigate }: SettingsMenuProps) {
  const { t } = useTranslation('nav');
  const { data: session } = useSessionQuery();
  const recurring = workforce && hasAnySessionPermission(session, ['missed_recurrence', 'recurring_templates']);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    function onDocClick(event: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        onClose();
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose();
      }
    }

    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={onToggle}
        onMouseEnter={() => prefetchSection('settings')}
        onFocus={() => prefetchSection('settings')}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-label={t('settingsMenu.ariaLabel')}
        title={t('settingsMenu.title')}
        className={cn(
          'inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-zinc-950/10 transition dark:border-white/10',
          isSettingsActive || isOpen
            ? 'border-emerald-700 bg-emerald-600 text-white'
            : 'bg-white text-zinc-700 hover:bg-zinc-50 dark:bg-white/5 dark:text-zinc-300 dark:hover:bg-white/10'
        )}
      >
        <Settings className="size-4" />
      </button>

      {isOpen && (
        <div
          role="menu"
          className="absolute end-0 top-10 z-40 max-h-[70dvh] overflow-y-auto w-[min(92vw,34rem)] rounded-xl border border-zinc-950/10 bg-white p-4 shadow-xl ring-1 ring-zinc-950/5 dark:border-white/10 dark:bg-zinc-900 dark:ring-white/10"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {SETTINGS_COLUMNS.map((col) => (
              <div key={col.headingKey} className="space-y-1">
                <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  {t(col.headingKey)}
                </p>
                {col.items.filter(item => item.section !== 'workforce-recurring' || recurring).map((item) => (
                  <button
                    key={`${col.headingKey}-${item.labelKey}`}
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
