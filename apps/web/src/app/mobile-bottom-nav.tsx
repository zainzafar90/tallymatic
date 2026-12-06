import { BookOpen, FileBarChart2, ShieldCheck, Users, Wallet } from 'lucide-react';
import { cn } from '../components/ui/cn';
import type { AppSection } from './desktop-sidebar';
import { useLocale } from './locale-context';

export interface MobileBottomNavProps {
  activeSection: AppSection;
  atRiskLots: number;
  onSelectSection: (section: AppSection) => void;
}

export function MobileBottomNav({
  activeSection,
  atRiskLots,
  onSelectSection,
}: MobileBottomNavProps) {
  const { t } = useLocale();

  const items: Array<{
    id: AppSection;
    label: string;
    icon: typeof Wallet;
    badgeCount?: number;
  }> = [
    { id: 'khata', label: t.navKhata.split(' ')[0] ?? 'Khata', icon: Wallet },
    { id: 'masters', label: 'Masters', icon: Users },
    { id: 'warranty', label: 'Warranty', icon: ShieldCheck, badgeCount: atRiskLots },
    { id: 'accounting', label: 'Ledger', icon: BookOpen },
    { id: 'reports', label: 'Reports', icon: FileBarChart2 },
  ];

  return (
    <nav
      aria-label="Mobile Navigation"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-950/10 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden dark:border-white/10 dark:bg-zinc-900/95"
    >
      <div className="grid grid-cols-5">
        {items.map((item) => {
          const Icon = item.icon;
          const isCurrent = activeSection === item.id;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              className={cn(
                'relative flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-2 text-xs font-semibold transition-colors',
                isCurrent
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-zinc-500 dark:text-zinc-400'
              )}
            >
              <span className="relative">
                <Icon className="size-5" />
                {item.badgeCount && item.badgeCount > 0 ? (
                  <span className="absolute -top-1.5 -end-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 font-mono-num text-[10px] font-bold text-white">
                    {item.badgeCount}
                  </span>
                ) : null}
              </span>
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
