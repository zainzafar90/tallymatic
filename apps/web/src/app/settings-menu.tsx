import { useEffect, useRef } from 'react';
import { Settings } from 'lucide-react';
import { cn } from '../components/ui/cn';
import type { AppSection, NavigateFn, NavParams } from './nav-items';

interface SettingsMenuItem {
  label: string;
  section: AppSection;
  params?: NavParams;
}

interface SettingsMenuColumn {
  heading: string;
  items: SettingsMenuItem[];
}

const SETTINGS_COLUMNS: SettingsMenuColumn[] = [
  {
    heading: 'Chart of Accounts',
    items: [
      { label: 'Journals & Ledger', section: 'accounting' },
      { label: 'Chart of Accounts', section: 'accounting-coa' },
      { label: 'Bank & Cash Accounts', section: 'settings', params: { settingsTab: 'bank-accounts' } },
      { label: 'Taxes & Year End', section: 'tax' },
    ],
  },
  {
    heading: 'Users & Roles',
    items: [
      { label: 'Users Management', section: 'settings', params: { settingsTab: 'users-roles' } },
      { label: 'Roles & Permissions', section: 'settings', params: { settingsTab: 'users-roles' } },
      { label: 'Lock Dates & Activity', section: 'settings', params: { settingsTab: 'activity' } },
    ],
  },
  {
    heading: 'Settings',
    items: [
      { label: 'Smart Settings', section: 'settings', params: { settingsTab: 'features' } },
      { label: 'Business Information', section: 'settings', params: { settingsTab: 'business' } },
      { label: 'Import Data & Plan', section: 'settings', params: { settingsTab: 'import-plan' } },
    ],
  },
];

export interface SettingsMenuProps {
  isOpen: boolean;
  isSettingsActive: boolean;
  onToggle: () => void;
  onClose: () => void;
  onNavigate: NavigateFn;
}

export function SettingsMenu({ isOpen, isSettingsActive, onToggle, onClose, onNavigate }: SettingsMenuProps) {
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
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-label="Open Settings"
        title="Settings & Smart Modules"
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
          className="absolute end-0 top-10 z-40 w-[min(92vw,34rem)] rounded-xl border border-zinc-950/10 bg-white p-4 shadow-xl ring-1 ring-zinc-950/5 dark:border-white/10 dark:bg-zinc-900 dark:ring-white/10"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {SETTINGS_COLUMNS.map((col) => (
              <div key={col.heading} className="space-y-1">
                <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  {col.heading}
                </p>
                {col.items.map((item) => (
                  <button
                    key={`${col.heading}-${item.label}`}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onNavigate(item.section, item.params);
                      onClose();
                    }}
                    className="block w-full cursor-pointer rounded-md px-2 py-1.5 text-start text-xs font-medium text-zinc-700 hover:bg-zinc-950/5 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    {item.label}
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
