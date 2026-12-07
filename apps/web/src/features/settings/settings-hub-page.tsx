import { useState } from 'react';
import { Building2, History, Landmark, Plug, ShieldCheck, Sliders } from 'lucide-react';
import type { NavigateFn } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { SectionHeader } from '../../components/ui/section-header';
import { PlatformPage } from '../platform/platform-page';
import { SettingsActivityPanel } from './settings-activity-panel';
import { SettingsBankAccountsPanel } from './settings-bank-accounts-panel';
import { SettingsBusinessPanel } from './settings-business-panel';
import { SettingsFeaturesPanel } from './settings-features-panel';
import { SettingsUsersRolesPanel } from './settings-users-roles-panel';

export type SettingsTabId = 'business' | 'bank-accounts' | 'users-roles' | 'features' | 'import-plan' | 'activity';

const SETTINGS_TABS: Array<{ id: SettingsTabId; label: string; icon: typeof Building2 }> = [
  { id: 'business', label: 'Business Profile', icon: Building2 },
  { id: 'bank-accounts', label: 'Bank & Cash Accounts', icon: Landmark },
  { id: 'users-roles', label: 'Users & Roles', icon: ShieldCheck },
  { id: 'features', label: 'Features & Print', icon: Sliders },
  { id: 'import-plan', label: 'Import Data & Plan', icon: Plug },
  { id: 'activity', label: 'Activity History', icon: History },
];

const VALID_TABS = new Set<string>(SETTINGS_TABS.map((tab) => tab.id));

export interface SettingsHubPageProps {
  initialTab?: string;
  onNavigate: NavigateFn;
}

export function SettingsHubPage({ initialTab, onNavigate }: SettingsHubPageProps) {
  const startTab: SettingsTabId = initialTab && VALID_TABS.has(initialTab) ? (initialTab as SettingsTabId) : 'business';
  const [activeTab, setActiveTab] = useState<SettingsTabId>(startTab);

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Settings"
        subtitle="Manage your company profile, bank and cash accounts, team access, invoice defaults, and data import."
        actions={<Badge color="emerald">Saved per business</Badge>}
      />

      <div className="flex flex-wrap gap-1 rounded-xl border border-zinc-950/10 bg-zinc-50 p-1 dark:border-white/10 dark:bg-white/5">
        {SETTINGS_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={
                active
                  ? 'inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-zinc-950'
                  : 'inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-zinc-600 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white'
              }
            >
              <Icon className="size-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'business' && <SettingsBusinessPanel />}
      {activeTab === 'bank-accounts' && <SettingsBankAccountsPanel onNavigate={onNavigate} />}
      {activeTab === 'users-roles' && <SettingsUsersRolesPanel />}
      {activeTab === 'features' && <SettingsFeaturesPanel onNavigate={onNavigate} />}
      {activeTab === 'import-plan' && <PlatformPage />}
      {activeTab === 'activity' && <SettingsActivityPanel />}
    </div>
  );
}
