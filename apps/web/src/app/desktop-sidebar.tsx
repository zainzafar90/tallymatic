import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Languages, LogOut, Moon, Sun } from 'lucide-react';
import { Badge } from '../components/ui/badge';
import { cn } from '../components/ui/cn';
import { Sidebar, SidebarBody, SidebarFooter, SidebarHeader, SidebarItem, SidebarSection } from '../components/ui/sidebar';
import type { SmartModulesDto } from '../features/settings/smart-settings.api';
import { useLocale } from './locale-context';
import { ERP_NAV_MENUS, findMenuKeyForSection, type AppSection } from './nav-items';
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
  onSignOut?: () => void;
}

function formatFiscalLabel(mode: string): string {
  if (mode === 'live') {
    return 'FBR: Live';
  }

  if (mode === 'sandbox') {
    return 'FBR: Sandbox';
  }

  return 'FBR: Off';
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
  onSignOut,
}: DesktopSidebarProps) {
  const { t, cycleLocale } = useLocale();
  const { isDark, toggleTheme } = useTheme();
  const [openMenu, setOpenMenu] = useState<string | null>(() => findMenuKeyForSection(activeSection));

  useEffect(() => {
    const owner = findMenuKeyForSection(activeSection);

    if (owner) {
      setOpenMenu(owner);
    }
  }, [activeSection]);

  const visibleMenus = ERP_NAV_MENUS.filter((m) => !m.moduleKey || modules[m.moduleKey]);

  return (
    <Sidebar>
      <SidebarHeader>
        <div className="flex items-center gap-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-zinc-950 text-xs font-bold text-white shadow-xs dark:bg-white dark:text-zinc-950">
            T
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm/5 font-semibold text-zinc-950 dark:text-white" title={orgName}>{orgName}</p>
            <button
              type="button"
              onClick={() => onSelectSection('settings')}
              className="cursor-pointer truncate rounded text-start text-[11px] text-zinc-500 hover:text-emerald-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:text-zinc-400 dark:hover:text-emerald-400"
            >
              {formatFiscalLabel(fiscalMode)} · Double-Entry
            </button>
          </div>
        </div>
      </SidebarHeader>

      <SidebarBody>
        <SidebarSection>
          {visibleMenus.map((menu) => {
            const Icon = menu.icon;

            if (menu.directSection) {
              const target = menu.directSection;

              return (
                <SidebarItem key={menu.key} isCurrent={activeSection === target} onClick={() => onSelectSection(target)}>
                  <Icon className="size-4 shrink-0" />
                  <span className="truncate">{menu.label}</span>
                </SidebarItem>
              );
            }

            const visibleChildren = (menu.children ?? []).filter((c) => !c.moduleKey || modules[c.moduleKey]);
            const isExpanded = openMenu === menu.key;
            const hasActiveChild = visibleChildren.some((c) => c.id === activeSection);
            const showGroupBadge = !isExpanded && visibleChildren.some((c) => c.showRiskBadge) && atRiskLots > 0;

            return (
              <div key={menu.key} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => setOpenMenu((prev) => (prev === menu.key ? null : menu.key))}
                  aria-expanded={isExpanded}
                  className={cn(
                    'flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-start text-sm/5 font-medium transition-colors',
                    hasActiveChild
                      ? 'bg-zinc-950/5 text-zinc-950 dark:bg-white/10 dark:text-white'
                      : 'text-zinc-700 hover:bg-zinc-950/5 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/5 dark:hover:text-white'
                  )}
                >
                  <Icon className="size-4 shrink-0" />
                  <span className="flex-1 truncate">{menu.label}</span>
                  {showGroupBadge && (
                    <Badge color="rose" className="font-mono-num px-1.5 py-0 text-[10px]">
                      {atRiskLots}
                    </Badge>
                  )}
                  {isExpanded ? (
                    <ChevronDown className="size-3.5 text-zinc-400" />
                  ) : (
                    <ChevronRight className="size-3.5 text-zinc-400 rtl:rotate-180" />
                  )}
                </button>

                {isExpanded && (
                  <div className="ms-4 space-y-0.5 border-s border-zinc-950/10 ps-2.5 py-1 dark:border-white/10">
                    {visibleChildren.map((child) => {
                      const isCurrent = activeSection === child.id;

                      return (
                        <button
                          key={`${menu.key}-${child.label}`}
                          type="button"
                          onClick={() => onSelectSection(child.id)}
                          className={cn(
                            'flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-start text-[13px]/5 transition-colors',
                            isCurrent
                              ? 'bg-emerald-50 font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300'
                              : 'font-medium text-zinc-600 hover:bg-zinc-950/5 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/5 dark:hover:text-white'
                          )}
                        >
                          <span className="truncate">{child.label}</span>
                          {child.showRiskBadge && atRiskLots > 0 && (
                            <Badge color="rose" className="font-mono-num px-1.5 py-0 text-[10px]">
                              {atRiskLots}
                            </Badge>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </SidebarSection>
      </SidebarBody>

      <SidebarFooter>
        {canSignOut && onSignOut && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-zinc-950/10 px-2.5 py-1.5 text-xs dark:border-white/10">
            <span className="truncate text-zinc-600 dark:text-zinc-300">{userEmail}</span>
            <button
              type="button"
              onClick={onSignOut}
              aria-label="Sign out"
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
            className="flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-zinc-950/10 bg-white px-2.5 text-xs font-semibold text-zinc-900 shadow-2xs hover:bg-zinc-50 dark:border-white/10 dark:bg-white/5 dark:text-white dark:hover:bg-white/10"
          >
            <Languages className="size-3.5 shrink-0" />
            <span>{t.shortLabel}</span>
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle dark mode"
            className="flex h-8 w-20 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-zinc-950/10 bg-white px-2.5 text-xs font-semibold text-zinc-900 shadow-2xs hover:bg-zinc-50 dark:border-white/10 dark:bg-white/5 dark:text-white dark:hover:bg-white/10"
          >
            {isDark ? <Sun className="size-3.5 shrink-0" /> : <Moon className="size-3.5 shrink-0" />}
            <span>{isDark ? 'Light' : 'Dark'}</span>
          </button>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
