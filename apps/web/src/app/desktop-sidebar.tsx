import { useEffect, useState } from 'react';
import { OrganizationSwitcher } from '../features/organizations/organization-switcher';
import { Sidebar, SidebarBody, SidebarHeader, SidebarItem, SidebarSection } from '../components/ui/sidebar';
import type { SmartModulesDto } from '../features/settings/smart-settings.api';
import { useTranslation } from 'react-i18next';
import { DesktopSidebarGroup } from './desktop-sidebar-group';
import { DesktopSidebarFooter } from './desktop-sidebar-footer';
import { railFade } from './sidebar-rail-fade';
import { ERP_NAV_MENUS, findMenuKeyForSection, resolveNavHighlightSection, type AppSection, type NavKey } from './nav-items';
import { prefetchSection } from './section-loaders';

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
  isRail?: boolean;
  onToggleRail?: () => void;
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
  isRail = false,
  onToggleRail,
}: DesktopSidebarProps) {
  const { t } = useTranslation('nav');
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

  /* Rail has no room for sub-items */
  function toggleGroup(key: string) {
    if (isRail) {
      setOpenMenu(key);
      onToggleRail?.();

      return;
    }

    setOpenMenu((prev) => (prev === key ? null : key));
  }

  return (
    <Sidebar>
      <SidebarHeader>
        <OrganizationSwitcher
          orgName={orgName}
          subtitle={fiscalKey ? t(fiscalKey) : null}
          iconOnly={isRail}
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
                  <SidebarItem
                    isCurrent={highlightSection === target} title={isRail ? t(menu.labelKey) : undefined}
                    onClick={() => onSelectSection(target)}
                  >
                    <Icon className="size-4 shrink-0" />
                    <span className={railFade(isRail)}>{t(menu.labelKey)}</span>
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
                isExpanded={!isRail && openMenu === menu.key}
                isRail={isRail}
                highlightSection={highlightSection}
                atRiskLots={atRiskLots}
                onToggle={() => toggleGroup(menu.key)}
                onSelectSection={onSelectSection}
              />
            );
          })}
        </SidebarSection>
      </SidebarBody>

      <DesktopSidebarFooter
        userEmail={userEmail} canSignOut={canSignOut} isRail={isRail}
        onSignOut={onSignOut} onToggleRail={onToggleRail}
      />
    </Sidebar>
  );
}
