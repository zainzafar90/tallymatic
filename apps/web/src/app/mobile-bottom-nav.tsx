import { useState } from 'react';
import { BookUser, LayoutDashboard, MoreHorizontal, Package, Plus, Store, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../components/ui/cn';
import type { SmartModulesDto } from '../features/settings/smart-settings.api';
import { useSessionQuery } from '../features/auth/auth.queries';
import { MobileNewSheet } from './mobile-new-sheet';
import { getQuickCreateColumns, resolveNavHighlightSection, type AppSection, type NavigateFn, type NavKey } from './nav-items';
import { prefetchSection } from './section-loaders';

export interface MobileBottomNavProps {
  activeSection: AppSection;
  atRiskLots: number;
  modules: SmartModulesDto;
  onNavigate: NavigateFn;
}

interface BarItem {
  id: AppSection | 'new';
  labelKey: NavKey;
  icon: LucideIcon;
  badgeCount?: number;
}

export function buildMobileBarItems(modules: SmartModulesDto, atRiskLots: number, canCreate = true): BarItem[] {
  const fourthSlot: BarItem = modules.pos
    ? { id: 'pos', labelKey: 'mobile.pos', icon: Store }
    : { id: 'inventory-products', labelKey: 'mobile.inventory', icon: Package };

  return [
    { id: 'dashboard', labelKey: 'mobile.dashboard', icon: LayoutDashboard },
    { id: 'khata', labelKey: 'mobile.khata', icon: BookUser },
    ...(canCreate ? [{ id: 'new' as const, labelKey: 'mobile.new' as NavKey, icon: Plus }] : []),
    fourthSlot,
    { id: 'settings', labelKey: 'mobile.more', icon: MoreHorizontal, badgeCount: atRiskLots > 0 ? atRiskLots : undefined },
  ];
}

export function MobileBottomNav({ activeSection, atRiskLots, modules, onNavigate }: MobileBottomNavProps) {
  const { t } = useTranslation('nav');
  const { data: session } = useSessionQuery();
  const [isNewOpen, setIsNewOpen] = useState(false);
  const highlightSection = resolveNavHighlightSection(activeSection);
  const canCreate = getQuickCreateColumns(modules, session).length > 0;
  const items = buildMobileBarItems(modules, atRiskLots, canCreate);

  function handleSelect(id: BarItem['id']) {
    if (id === 'new') {
      setIsNewOpen(true);

      return;
    }

    onNavigate(id);
  }

  return (
    <>
      <nav
        aria-label={t('shell.mobileNav')}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-950/10 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden dark:border-white/10 dark:bg-zinc-900/95"
      >
        <div className={cn('grid', items.length === 5 ? 'grid-cols-5' : 'grid-cols-4')}>
          {items.map((item) => {
            const Icon = item.icon;
            const isCurrent = item.id !== 'new' && highlightSection === item.id;

            return (
              <button
                key={item.id}
                type="button"
                onTouchStart={() => item.id !== 'new' && prefetchSection(item.id)}
                onClick={() => handleSelect(item.id)}
                className={cn(
                  'relative flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-2 text-xs font-semibold transition-colors',
                  isCurrent ? 'text-emerald-600 dark:text-emerald-400' : 'text-zinc-500 dark:text-zinc-400'
                )}
              >
                <span className={cn('relative', item.id === 'new' && 'rounded-full bg-emerald-600 p-1.5 text-white')}>
                  <Icon className="size-5" />
                  {item.badgeCount ? (
                    <span className="absolute -top-1.5 -end-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 font-mono-num text-[10px] font-bold text-white">
                      {item.badgeCount}
                    </span>
                  ) : null}
                </span>
                <span className="truncate">{t(item.labelKey)}</span>
              </button>
            );
          })}
        </div>
      </nav>
      <MobileNewSheet isOpen={isNewOpen} modules={modules} onClose={() => setIsNewOpen(false)} onNavigate={onNavigate} />
    </>
  );
}
