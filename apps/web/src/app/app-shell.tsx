import { lazy, Suspense, useEffect, useState } from 'react';
import { Languages, Moon, Sun } from 'lucide-react';
import { Toaster } from 'sonner';
import { Button } from '../components/ui/button';
import { SidebarLayout } from '../components/ui/sidebar-layout';
import { useKhataOverview } from '../features/khata/khata.queries';
import { CommandPalette } from './command-palette';
import { DesktopSidebar, type AppSection } from './desktop-sidebar';
import { useLocale } from './locale-context';
import { MobileBottomNav } from './mobile-bottom-nav';
import { useTheme } from './theme-provider';
import { useUrlParam } from './url-state';

const KhataPage = lazy(() =>
  import('../features/khata/khata-page').then((mod) => ({ default: mod.KhataPage }))
);
const AccountingPage = lazy(() =>
  import('../features/accounting/accounting-page').then((mod) => ({ default: mod.AccountingPage }))
);
const ShelfWarrantyPage = lazy(() =>
  import('../features/shelf-warranty/shelf-warranty-page').then((mod) => ({ default: mod.ShelfWarrantyPage }))
);
const ReportsPage = lazy(() =>
  import('../features/reports/reports-page').then((mod) => ({ default: mod.ReportsPage }))
);

function normalizeSection(raw: string): AppSection {
  if (raw === 'warranty' || raw === 'accounting' || raw === 'reports') {
    return raw;
  }

  return 'khata';
}

export function AppShell() {
  const [rawSection, setSectionParam] = useUrlParam('tab', 'khata', { push: true });
  const activeSection = normalizeSection(rawSection);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);

  const { t, cycleLocale } = useLocale();
  const { isDark, toggleTheme } = useTheme();
  const khataQuery = useKhataOverview();

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setIsPaletteOpen((prev) => !prev);
      } else if (event.key === 'Escape') {
        setIsPaletteOpen(false);
      }
    }

    window.addEventListener('keydown', handleKeyDown);

    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const orgName = khataQuery.data?.org.name ?? 'Tallymatic ERP';
  const atRiskLots = khataQuery.data?.summary.atRiskLots ?? 0;

  function handleSelectSection(next: AppSection) {
    setSectionParam(next);
    setIsMobileSidebarOpen(false);
  }

  return (
    <>
      <SidebarLayout
        isMobileSidebarOpen={isMobileSidebarOpen}
        onMobileSidebarChange={setIsMobileSidebarOpen}
        mobileHeader={
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm/5 font-semibold text-zinc-950 dark:text-white">{orgName}</p>
              <p className="truncate text-xs text-emerald-600 dark:text-emerald-400">FBR: OFF</p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={cycleLocale}
                className="inline-flex h-8 w-20 items-center justify-center gap-1 rounded-lg border border-zinc-950/10 bg-zinc-50 px-2 text-xs font-semibold text-zinc-900 dark:border-white/10 dark:bg-white/5 dark:text-white"
              >
                <Languages className="size-3.5 shrink-0" />
                <span>{t.shortLabel}</span>
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle theme"
                className="inline-flex size-8 items-center justify-center rounded-lg border border-zinc-950/10 bg-zinc-50 text-zinc-700 dark:border-white/10 dark:bg-white/5 dark:text-zinc-200"
              >
                {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
              </button>
            </div>
          </div>
        }
        sidebar={
          <DesktopSidebar
            orgName={orgName}
            activeSection={activeSection}
            atRiskLots={atRiskLots}
            onSelectSection={handleSelectSection}
            onOpenCommandPalette={() => setIsPaletteOpen(true)}
          />
        }
        mobileBottomNav={
          <MobileBottomNav
            activeSection={activeSection}
            atRiskLots={atRiskLots}
            onSelectSection={handleSelectSection}
          />
        }
      >
        {khataQuery.isPending && !khataQuery.data && (
          <div className="py-12 text-center text-base/7 text-zinc-500 sm:text-sm/6 dark:text-zinc-400">
            Loading live double-entry ledger...
          </div>
        )}
        {khataQuery.isError && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
            <span>API unreachable: {(khataQuery.error as Error).message}</span>
            <Button size="xs" variant="outline" onClick={() => void khataQuery.refetch()}>
              {t.retryLabel}
            </Button>
          </div>
        )}

        <Suspense
          fallback={
            <div className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
              Loading view...
            </div>
          }
        >
          {activeSection === 'khata' && khataQuery.data && <KhataPage data={khataQuery.data} />}
          {activeSection === 'warranty' && khataQuery.data && (
            <ShelfWarrantyPage today={khataQuery.data.today} />
          )}
          {activeSection === 'accounting' && khataQuery.data && (
            <AccountingPage businessUnits={khataQuery.data.businessUnits} />
          )}
          {activeSection === 'reports' && <ReportsPage />}
        </Suspense>
      </SidebarLayout>

      <CommandPalette
        isOpen={isPaletteOpen}
        onClose={() => setIsPaletteOpen(false)}
        onNavigate={handleSelectSection}
      />
      <Toaster richColors position="top-right" theme={isDark ? 'dark' : 'light'} />
    </>
  );
}
