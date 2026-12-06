import {
  BookOpen,
  Command,
  ExternalLink,
  FileBarChart2,
  Landmark,
  Languages,
  LogOut,
  Moon,
  ShieldCheck,
  ShoppingBag,
  Sun,
  Users,
  Wallet,
} from 'lucide-react';
import { Badge } from '../components/ui/badge';
import {
  Sidebar,
  SidebarBody,
  SidebarFooter,
  SidebarHeader,
  SidebarHeading,
  SidebarItem,
  SidebarSection,
} from '../components/ui/sidebar';
import { useLocale } from './locale-context';
import { useTheme } from './theme-provider';

export type AppSection =
  | 'khata'
  | 'purchases'
  | 'banking'
  | 'masters'
  | 'warranty'
  | 'accounting'
  | 'reports';

export interface DesktopSidebarProps {
  orgName: string;
  userEmail?: string;
  canSignOut?: boolean;
  activeSection: AppSection;
  atRiskLots: number;
  onSelectSection: (section: AppSection) => void;
  onOpenCommandPalette: () => void;
  onSignOut?: () => void;
}

export function DesktopSidebar({
  orgName,
  userEmail,
  canSignOut = false,
  activeSection,
  atRiskLots,
  onSelectSection,
  onOpenCommandPalette,
  onSignOut,
}: DesktopSidebarProps) {
  const { t, cycleLocale } = useLocale();
  const { isDark, toggleTheme } = useTheme();

  return (
    <Sidebar>
      <SidebarHeader>
        <div className="flex items-center gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-zinc-950 text-sm font-bold text-white shadow-xs dark:bg-white dark:text-zinc-950">
            T
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm/5 font-semibold text-zinc-950 dark:text-white">{orgName}</p>
            <div className="mt-0.5 flex items-center gap-1.5">
              <Badge color="emerald" className="px-1.5 py-0 text-[11px]">
                FBR: OFF
              </Badge>
              <span className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">v2 Ledger</span>
            </div>
          </div>
        </div>
      </SidebarHeader>

      <SidebarBody>
        <div>
          <SidebarHeading>Daily Counter</SidebarHeading>
          <SidebarSection>
            <SidebarItem
              isCurrent={activeSection === 'khata'}
              onClick={() => onSelectSection('khata')}
            >
              <Wallet className="size-5 shrink-0 sm:size-4" />
              <span className="truncate">{t.navKhata}</span>
            </SidebarItem>
            <SidebarItem
              isCurrent={activeSection === 'purchases'}
              onClick={() => onSelectSection('purchases')}
            >
              <ShoppingBag className="size-5 shrink-0 sm:size-4" />
              <span className="truncate">{t.navPurchases}</span>
            </SidebarItem>
            <SidebarItem
              isCurrent={activeSection === 'banking'}
              onClick={() => onSelectSection('banking')}
            >
              <Landmark className="size-5 shrink-0 sm:size-4" />
              <span className="truncate">{t.navBanking}</span>
            </SidebarItem>
            <SidebarItem
              isCurrent={activeSection === 'masters'}
              onClick={() => onSelectSection('masters')}
            >
              <Users className="size-5 shrink-0 sm:size-4" />
              <span className="truncate">{t.navMasters}</span>
            </SidebarItem>
          </SidebarSection>
        </div>

        <div>
          <SidebarHeading>Stock & Protection</SidebarHeading>
          <SidebarSection>
            <SidebarItem
              isCurrent={activeSection === 'warranty'}
              onClick={() => onSelectSection('warranty')}
              badge={
                atRiskLots > 0 ? (
                  <Badge color="rose" className="font-mono-num px-1.5 py-0 text-[11px]">
                    {atRiskLots}
                  </Badge>
                ) : undefined
              }
            >
              <ShieldCheck className="size-5 shrink-0 sm:size-4" />
              <span className="truncate">{t.navWarranty}</span>
            </SidebarItem>
          </SidebarSection>
        </div>

        <div>
          <SidebarHeading>Accounting & ERP</SidebarHeading>
          <SidebarSection>
            <SidebarItem
              isCurrent={activeSection === 'accounting'}
              onClick={() => onSelectSection('accounting')}
            >
              <BookOpen className="size-5 shrink-0 sm:size-4" />
              <span className="truncate">{t.navAccounting}</span>
            </SidebarItem>
            <SidebarItem
              isCurrent={activeSection === 'reports'}
              onClick={() => onSelectSection('reports')}
            >
              <FileBarChart2 className="size-5 shrink-0 sm:size-4" />
              <span className="truncate">{t.navReports}</span>
            </SidebarItem>
          </SidebarSection>
        </div>

        <div className="mt-auto">
          <SidebarSection>
            <SidebarItem onClick={onOpenCommandPalette}>
              <Command className="size-5 shrink-0 sm:size-4" />
              <span className="truncate">Quick Jump</span>
              <kbd className="ms-auto rounded bg-zinc-950/5 px-1.5 py-0.5 font-mono-num text-[11px] text-zinc-500 dark:bg-white/10 dark:text-zinc-400">
                ⌘K
              </kbd>
            </SidebarItem>
            <a
              href="/docs"
              target="_blank"
              rel="noreferrer"
              className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-sm/5 font-medium text-zinc-700 hover:bg-zinc-950/5 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/5 dark:hover:text-white"
            >
              <ExternalLink className="size-4 shrink-0" />
              <span className="truncate">OpenAPI Docs</span>
            </a>
          </SidebarSection>
        </div>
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
            className="flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-zinc-950/10 bg-white px-2.5 text-xs font-semibold text-zinc-900 shadow-2xs hover:bg-zinc-50 dark:border-white/10 dark:bg-white/5 dark:text-white dark:hover:bg-white/10"
          >
            <Languages className="size-3.5 shrink-0" />
            <span>{t.shortLabel}</span>
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle dark mode"
            className="flex h-9 w-20 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-zinc-950/10 bg-white px-2.5 text-xs font-semibold text-zinc-900 shadow-2xs hover:bg-zinc-50 dark:border-white/10 dark:bg-white/5 dark:text-white dark:hover:bg-white/10"
          >
            {isDark ? <Sun className="size-3.5 shrink-0" /> : <Moon className="size-3.5 shrink-0" />}
            <span>{isDark ? 'Light' : 'Dark'}</span>
          </button>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
