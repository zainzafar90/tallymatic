import { useState } from 'react';
import { BookOpen, Building2, History, Landmark, Plug, Scale, ShieldCheck, Sliders } from 'lucide-react';
import type { AppSection, NavigateFn } from '../../app/nav-items';
import { cn } from '../../components/ui/cn';
import { PlatformPage } from '../platform/platform-page';
import { SettingsActivityPanel } from './settings-activity-panel';
import { SettingsBankAccountsPanel } from './settings-bank-accounts-panel';
import { SettingsBusinessPanel } from './settings-business-panel';
import { SettingsFeaturesPanel } from './settings-features-panel';
import { SettingsUsersRolesPanel } from './settings-users-roles-panel';

export type SettingsTabId = 'features' | 'business' | 'bank-accounts' | 'users-roles' | 'import-plan' | 'activity';

interface SettingsNavItem {
  id: SettingsTabId;
  label: string;
  icon: typeof Building2;
}

const SETTINGS_GROUPS: Array<{ heading: string; items: SettingsNavItem[] }> = [
  {
    heading: 'General',
    items: [
      { id: 'features', label: 'Smart Settings', icon: Sliders },
      { id: 'business', label: 'Business Information', icon: Building2 },
      { id: 'bank-accounts', label: 'Bank & Cash Accounts', icon: Landmark },
      { id: 'import-plan', label: 'Import Data & Plan', icon: Plug },
    ],
  },
  {
    heading: 'Users & Access',
    items: [
      { id: 'users-roles', label: 'Users & Roles', icon: ShieldCheck },
      { id: 'activity', label: 'Activity & Lock Log', icon: History },
    ],
  },
];

const ACCOUNTING_LINKS: Array<{ section: AppSection; label: string; icon: typeof BookOpen }> = [
  { section: 'accounting', label: 'Journals & Chart of Accounts', icon: BookOpen },
  { section: 'tax', label: 'Taxes & Year End', icon: Scale },
];

const VALID_TABS = new Set<string>(SETTINGS_GROUPS.flatMap((g) => g.items.map((i) => i.id)));

export interface SettingsHubPageProps {
  initialTab?: string;
  onNavigate: NavigateFn;
}

export function SettingsHubPage({ initialTab, onNavigate }: SettingsHubPageProps) {
  const startTab: SettingsTabId = initialTab && VALID_TABS.has(initialTab) ? (initialTab as SettingsTabId) : 'features';
  const [activeTab, setActiveTab] = useState<SettingsTabId>(startTab);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-white">Settings</h1>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <aside className="lg:col-span-3">
          <nav className="space-y-4 rounded-xl border border-zinc-950/10 bg-white p-3 dark:border-white/10 dark:bg-zinc-900/60">
            {SETTINGS_GROUPS.map((grp) => (
              <div key={grp.heading} className="space-y-1">
                <p className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                  {grp.heading}
                </p>
                {grp.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab(item.id)}
                      className={cn(
                        'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-xs font-medium transition-colors',
                        active
                          ? 'bg-emerald-50 font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300'
                          : 'text-zinc-700 hover:bg-zinc-950/5 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/5 dark:hover:text-white'
                      )}
                    >
                      <Icon className="size-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}

            <div className="space-y-1 border-t border-zinc-950/10 pt-3 dark:border-white/10">
              <p className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                Accounting &amp; Tax
              </p>
              {ACCOUNTING_LINKS.map((link) => {
                const Icon = link.icon;

                return (
                  <button
                    key={link.section}
                    type="button"
                    onClick={() => onNavigate(link.section)}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-950/5 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/5 dark:hover:text-white"
                  >
                    <Icon className="size-4 shrink-0 text-zinc-400" />
                    <span className="truncate">{link.label}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        </aside>

        <div className="min-w-0 lg:col-span-9">
          {activeTab === 'features' && <SettingsFeaturesPanel />}
          {activeTab === 'business' && <SettingsBusinessPanel />}
          {activeTab === 'bank-accounts' && <SettingsBankAccountsPanel onNavigate={onNavigate} />}
          {activeTab === 'users-roles' && <SettingsUsersRolesPanel />}
          {activeTab === 'import-plan' && <PlatformPage />}
          {activeTab === 'activity' && <SettingsActivityPanel />}
        </div>
      </div>
    </div>
  );
}
