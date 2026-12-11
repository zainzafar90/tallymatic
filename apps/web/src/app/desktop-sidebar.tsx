import { useEffect, useState } from 'react';
import { Languages, LogOut, Moon, Sun } from 'lucide-react';
import { OrganizationSwitcher } from '../features/organizations/organization-switcher';
import { Sidebar, SidebarBody, SidebarFooter, SidebarHeader, SidebarItem, SidebarSection } from '../components/ui/sidebar';
import type { SmartModulesDto } from '../features/settings/smart-settings.api';
import { useTranslation } from 'react-i18next';
import { DesktopSidebarGroup } from './desktop-sidebar-group';
import { useLocale } from './locale-context';
import { ERP_NAV_MENUS, findMenuKeyForSection, resolveNavHighlightSection, type AppSection, type NavKey } from './nav-items';
import { prefetchSection } from './section-loaders';
import { useTheme } from './theme-provider';

export type { AppSection } from './nav-items';

export interface DesktopSidebarProps {
  orgName: string;
  fiscalMode: string;
  userEmail?: string;
  canSignOut?: boolean;
  activeSection: AppSection;
  atRiskLots: number;
  modules: SmartModulesDto;
  onSelectSection: (section: AppSection) => void;
  onOrgSwitched?: () => void;
  onSignOut?: () => void;
}

const FISCAL_LABEL_KEYS: Record<string, NavKey> = {
  live: 'fiscal.live',
  sandbox: 'fiscal.sandbox',
};

export function fiscalLabelKey(mode: string): NavKey | null {
  return FISCAL_LABEL_KEYS[mode] ?? null;
}

export function DesktopSidebar({
  orgName,
  fiscalMode,
  userEmail,
  canSignOut = false,
  activeSection,
  atRiskLots,
  modules,
  onSelectSection,
  onOrgSwitched,
  onSignOut,
}: DesktopSidebarProps) {
  const { t } = useTranslation('nav');
  const { shortLabel, cycleLocale } = useLocale();
  const { isDark, toggleTheme } = useTheme();
  const [openMenu, setOpenMenu] = useState<string | null>(() => findMenuKeyForSection(activeSection));

  useEffect(() => {
    const owner = findMenuKeyForSection(activeSection);

    if (owner) {
      setOpenMenu(owner);
    }
  }, [activeSection]);

  const highlightSection = resolveNavHighlightSection(activeSection);
  const visibleMenus = ERP_NAV_MENUS.filter((m) => !m.moduleKey || modules[m.moduleKey]);
  const fiscalKey = fiscalLabelKey(fiscalMode);

  return (
    <Sidebar>
      <SidebarHeader>
        <OrganizationSwitcher
          orgName={orgName}
          subtitle={fiscalKey ? t(fiscalKey) : null}
          onSwitched={onOrgSwitched}
        />
      </SidebarHeader>

      <SidebarBody>
        <SidebarSection>
          {visibleMenus.map((menu) => {
            const Icon = menu.icon;

            if (menu.directSection) {
              const target = menu.directSection;

              return (
                <div key={menu.key} onMouseEnter={() => prefetchSection(target)} onFocus={() => prefetchSection(target)}>
                  <SidebarItem isCurrent={highlightSection === target} onClick={() => onSelectSection(target)}>
                    <Icon className="size-4 shrink-0" />
                    <span className="truncate">{t(menu.labelKey)}</span>
                  </SidebarItem>
                </div>
              );
            }

            return (
              <DesktopSidebarGroup
                key={menu.key}
                groupKey={menu.key}
                icon={Icon}
                labelKey={menu.labelKey}
                items={(menu.children ?? []).filter((c) => !c.moduleKey || modules[c.moduleKey])}
                isExpanded={openMenu === menu.key}
                highlightSection={highlightSection}
                atRiskLots={atRiskLots}
                onToggle={() => setOpenMenu((prev) => (prev === menu.key ? null : menu.key))}
                onSelectSection={onSelectSection}
              />
            );
          })}
        </SidebarSection>
      </SidebarBody>

      <SidebarFooter>
        {canSignOut && onSignOut && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-zinc-950/10 px-2.5 py-1.5 text-xs dark:border-white/10">
            <span dir="ltr" className="truncate text-zinc-600 dark:text-zinc-300">{userEmail}</span>
            <button
              type="button"
              onClick={onSignOut}
              aria-label={t('shell.signOut')}
              className="cursor-pointer rounded p-1 text-zinc-500 hover:bg-zinc-950/5 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white"
            >
              <LogOut className="size-3.5" />
            </button>
          </div>
        )}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={cycleLocale}
            aria-label={t('shell.switchLanguage', { current: shortLabel })}
            className="flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-zinc-950/10 bg-white px-2.5 text-xs font-semibold text-zinc-900 shadow-2xs hover:bg-zinc-50 dark:border-white/10 dark:bg-white/5 dark:text-white dark:hover:bg-white/10"
          >
            <Languages className="size-3.5 shrink-0" />
            <span>{shortLabel}</span>
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={t('shell.toggleTheme')}
            className="flex h-8 w-20 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-zinc-950/10 bg-white px-2.5 text-xs font-semibold text-zinc-900 shadow-2xs hover:bg-zinc-50 dark:border-white/10 dark:bg-white/5 dark:text-white dark:hover:bg-white/10"
          >
            {isDark ? <Sun className="size-3.5 shrink-0" /> : <Moon className="size-3.5 shrink-0" />}
            <span>{isDark ? t('shell.themeLight') : t('shell.themeDark')}</span>
          </button>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
