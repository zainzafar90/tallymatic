import { FileBarChart2, LayoutDashboard, ReceiptText, Settings, Zap } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../components/ui/cn';
import { resolveNavHighlightSection, type AppSection, type NavKey } from './nav-items';
import { prefetchSection } from './section-loaders';

export interface MobileBottomNavProps {
  activeSection: AppSection;
  atRiskLots: number;
  onSelectSection: (section: AppSection) => void;
}

export function MobileBottomNav({ activeSection, atRiskLots, onSelectSection }: MobileBottomNavProps) {
  const { t } = useTranslation('nav');
  const highlightSection = resolveNavHighlightSection(activeSection);
  const items: Array<{ id: AppSection; labelKey: NavKey; icon: typeof Zap; badgeCount?: number }> = [
    { id: 'khata', labelKey: 'mobile.khata', icon: Zap },
    { id: 'dashboard', labelKey: 'mobile.dashboard', icon: LayoutDashboard },
    { id: 'sales-invoices', labelKey: 'mobile.invoices', icon: ReceiptText },
    { id: 'reports', labelKey: 'mobile.reports', icon: FileBarChart2 },
    { id: 'settings', labelKey: 'mobile.settings', icon: Settings, badgeCount: atRiskLots > 0 ? atRiskLots : undefined },
  ];

  return (
    <nav
      aria-label={t('shell.mobileNav')}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-950/10 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden dark:border-white/10 dark:bg-zinc-900/95"
    >
      <div className="grid grid-cols-5">
        {items.map((item) => {
          const Icon = item.icon;
          const isCurrent = highlightSection === item.id;

          return (
            <button
              key={item.id}
              type="button"
              onTouchStart={() => prefetchSection(item.id)}
              onMouseEnter={() => prefetchSection(item.id)}
              onClick={() => onSelectSection(item.id)}
              className={cn(
                'relative flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-2 text-xs font-semibold transition-colors',
                isCurrent ? 'text-emerald-600 dark:text-emerald-400' : 'text-zinc-500 dark:text-zinc-400'
              )}
            >
              <span className="relative">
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
  );
}
